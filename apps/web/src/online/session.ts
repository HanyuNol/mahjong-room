import { Client } from '@colyseus/sdk';
import {
  DEFAULT_RULE_CONFIG,
  isValidRuleConfig,
  type Action,
  type PlayerView,
  type RuleConfig,
  type SeatIndex,
} from '@mahjong/core';
import { isValidName, isValidRoomCode, normalizeName, normalizeRoomCode } from '@mahjong/room';
import type { BotDifficulty } from '@mahjong/room';
import {
  PROTOCOL_VERSION,
  ROOM_PROTOCOL_MESSAGES,
  isSeatIndexValue,
  type BotDifficulty as ProtocolBotDifficulty,
  type PublicSeatView,
  type RoomCommand,
} from '@mahjong/protocol';
import type { OnlineConnectionState, UiPublicSeat, UiPublicSeats } from '../ui/types';
import { OnlineCommandError, mapJoinError, mapRequestError } from './errors';
import { parseHandHistoryJson } from './handHistory';
import { clearResumeSession, saveResumeSession, type ResumeStorageLike } from './resumeStorage';
import type {
  OnlineClosedReason,
  OnlineRoomOptions,
  OnlineRoomSession,
  OnlineRoomSnapshot,
} from './types';

const ROOM_NAME = 'mahjong';
const REQUEST_TIMEOUT_MS = 8000;
const REVISION_WAIT_TIMEOUT_MS = 5000;
const INITIAL_STATE_TIMEOUT_MS = 6000;
const DEFAULT_DEV_SERVER_URL = 'http://127.0.0.1:2567';
const RECONNECT_INITIAL_DELAY_MS = 500;
const RECONNECT_MAX_DELAY_MS = 4000;
const DEFAULT_RECONNECT_TIMEOUT_MS = 300_000;
const DEFAULT_TURN_TIMEOUT_MS = 20_000;
const RECONNECT_EXPIRED_FALLBACK_MESSAGE = '重连已过期或令牌无效，请重新加入房间';

export function computeReconnectDelay(attemptIndex: number): number {
  const safeIndex = Math.max(0, Math.floor(attemptIndex));
  return Math.min(RECONNECT_MAX_DELAY_MS, RECONNECT_INITIAL_DELAY_MS * 2 ** Math.min(safeIndex, 3));
}

interface RawSeat {
  kind?: unknown;
  name?: unknown;
  connected?: unknown;
  difficulty?: unknown;
}

interface RawPrivateView {
  seat?: unknown;
  json?: unknown;
  reconnectToken?: unknown;
}

interface RawRoomState {
  code?: unknown;
  status?: unknown;
  hostSeat?: unknown;
  seats?: RawSeat[];
  round?: unknown;
  nextDealerSeat?: unknown;
  ruleMinFan?: unknown;
  ruleAllowRobbingKong?: unknown;
  turnDeadlineAt?: unknown;
  turnTimeoutMs?: unknown;
  handHistoryJson?: unknown;
  revision?: unknown;
  privateViews?: RawPrivateView[];
}

interface RoomLike {
  roomId: string;
  sessionId: string;
  state: RawRoomState;
  reconnection?: { enabled?: boolean };
  request(type: string, payload: unknown, options?: { timeout?: number }): Promise<unknown>;
  onStateChange(callback: (state: unknown) => void): unknown;
  onLeave(callback: (code: number, reason?: string) => void): unknown;
  onDrop?(callback: (code: number, reason?: string) => void): unknown;
  onMessage?(type: string, callback: (payload: unknown) => void): unknown;
  onError(callback: (code: number, message?: string) => void): unknown;
  leave(consented?: boolean): Promise<number>;
}

export function resolveServerUrl(override?: string): string {
  if (override !== undefined && override.length > 0) return override;
  const envUrl = import.meta.env.VITE_SERVER_URL as string | undefined;
  if (typeof envUrl === 'string' && envUrl.length > 0) return envUrl;
  if (import.meta.env.DEV) return DEFAULT_DEV_SERVER_URL;
  if (typeof window !== 'undefined') return window.location.origin;
  return DEFAULT_DEV_SERVER_URL;
}

function emptySeats(): UiPublicSeats {
  return [{ kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }];
}

function createInitialSnapshot(): OnlineRoomSnapshot {
  return {
    status: 'lobby',
    hostSeat: 0,
    humanSeat: 0,
    seats: emptySeats(),
    round: 0,
    nextDealerSeat: 0,
    ruleConfig: { ...DEFAULT_RULE_CONFIG },
    playerView: null,
    awaitingHuman: false,
    handHistory: [],
    turnTimer: null,
    roomCode: '',
    connectionState: 'idle',
    turnDeadlineAt: 0,
    turnTimeoutMs: DEFAULT_TURN_TIMEOUT_MS,
    revision: 0,
  };
}

function parsePublicSeat(raw: RawSeat): UiPublicSeat {
  if (raw.kind === 'human' && typeof raw.name === 'string') {
    return { kind: 'human', name: raw.name, connected: raw.connected !== false };
  }
  if (raw.kind === 'bot' && typeof raw.name === 'string') {
    const difficulty: ProtocolBotDifficulty =
      raw.difficulty === 'hard' ? 'hard' : raw.difficulty === 'normal' ? 'normal' : 'easy';
    return { kind: 'bot', name: raw.name, difficulty };
  }
  return { kind: 'empty' };
}

function toArrayLike<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { length?: unknown }).length === 'number'
  ) {
    const source = value as { length: number; [index: number]: T };
    const result: T[] = [];
    for (let index = 0; index < source.length; index += 1) {
      const item = source[index];
      if (item !== undefined) result.push(item);
    }
    return result;
  }
  return [];
}

function parseRuleConfigSnapshot(raw: RawRoomState): RuleConfig {
  const minFan =
    raw.ruleMinFan === 0 || raw.ruleMinFan === 4 || raw.ruleMinFan === 8
      ? raw.ruleMinFan
      : DEFAULT_RULE_CONFIG.minFan;
  const allowRobbingKong =
    typeof raw.ruleAllowRobbingKong === 'boolean'
      ? raw.ruleAllowRobbingKong
      : DEFAULT_RULE_CONFIG.allowRobbingKong;
  const candidate: RuleConfig = {
    minFan,
    allowMultipleWinners: false,
    allowRobbingKong,
  };
  return isValidRuleConfig(candidate) ? candidate : { ...DEFAULT_RULE_CONFIG };
}

function parseSeats(rawSeats: RawSeat[] | undefined): UiPublicSeats {
  const seats: UiPublicSeat[] = [];
  for (let index = 0; index < 4; index += 1) {
    const raw = rawSeats?.[index];
    seats.push(raw === undefined ? { kind: 'empty' } : parsePublicSeat(raw));
  }
  return [seats[0]!, seats[1]!, seats[2]!, seats[3]!];
}

function parsePlayerView(json: string): PlayerView | null {
  if (json.trim().length === 0 || json === 'null') return null;
  try {
    const parsed = JSON.parse(json) as unknown;
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      typeof (parsed as { seat?: unknown }).seat !== 'number' ||
      !Array.isArray((parsed as { hand?: unknown }).hand) ||
      !Array.isArray((parsed as { legalActions?: unknown }).legalActions)
    ) {
      return null;
    }
    return parsed as PlayerView;
  } catch {
    return null;
  }
}

interface RevisionWaiter {
  revision: number;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function createRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function isProtocolErrorCode(value: unknown): value is OnlineCommandError['code'] {
  return typeof value === 'string' && value.length > 0;
}

class OnlineRoomSessionImpl implements OnlineRoomSession {
  private readonly serverUrl: string;
  private readonly resumeStorage: ResumeStorageLike | null | undefined;
  private readonly reconnectTimeoutMs: number;
  private room: RoomLike | null = null;
  private snapshot: OnlineRoomSnapshot = createInitialSnapshot();
  private readonly listeners = new Set<(snapshot: OnlineRoomSnapshot) => void>();
  private revisionWaiters = new Set<RevisionWaiter>();
  private readyWaiters: Array<{
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private disposed = false;
  private intentionalLeave = false;
  private stateReady = false;
  private connectionState: OnlineConnectionState = 'idle';
  private reconnectToken: string | null = null;
  private autoReconnectEnabled = false;
  private reconnectLoopActive = false;
  private reconnectAttemptCount = 0;
  private reconnectDeadline: number | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private dissolving = false;

  constructor(options: OnlineRoomOptions = {}) {
    this.serverUrl = resolveServerUrl(options.serverUrl);
    this.resumeStorage = options.resumeStorage;
    const timeout = options.reconnectTimeoutMs ?? DEFAULT_RECONNECT_TIMEOUT_MS;
    if (!Number.isFinite(timeout) || timeout <= 0) {
      throw new RangeError('reconnectTimeoutMs 必须为正数毫秒');
    }
    this.reconnectTimeoutMs = timeout;
  }

  getSnapshot(): OnlineRoomSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: OnlineRoomSnapshot) => void): () => void {
    if (this.disposed) return () => {};
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async createRoom(name: string): Promise<void> {
    this.assertCanConnect();
    const normalized = this.validateName(name);
    this.connectionState = 'connecting';
    this.notifySnapshot();
    const client = new Client(this.serverUrl);
    let room: RoomLike;
    try {
      room = (await client.create(ROOM_NAME, {
        name: normalized,
        protocolVersion: PROTOCOL_VERSION,
      })) as unknown as RoomLike;
    } catch (error) {
      this.failInitialConnect();
      throw error instanceof OnlineCommandError ? error : mapJoinError(error);
    }
    try {
      await this.attachRoom(room);
    } catch (error) {
      this.failInitialConnect();
      throw error instanceof OnlineCommandError ? error : mapJoinError(error);
    }
    if (this.disposed) {
      this.dropRoomReference();
      throw new OnlineCommandError('CONNECTION_ERROR', '会话已关闭');
    }
    this.autoReconnectEnabled = true;
    this.connectionState = 'connected';
    this.rebuildSnapshot();
  }

  async joinByCode(code: string, name: string): Promise<void> {
    this.assertCanConnect();
    const normalizedCode = normalizeRoomCode(code);
    if (!isValidRoomCode(normalizedCode)) {
      throw new OnlineCommandError(
        'INVALID_ROOM_CODE',
        '房间码必须为 6 位字母数字（不含 I/O/0/1）',
      );
    }
    const normalizedName = this.validateName(name);
    this.connectionState = 'connecting';
    this.notifySnapshot();
    const client = new Client(this.serverUrl);
    let room: RoomLike;
    try {
      room = (await client.joinById(normalizedCode, {
        name: normalizedName,
        protocolVersion: PROTOCOL_VERSION,
      })) as unknown as RoomLike;
    } catch (error) {
      this.failInitialConnect();
      throw error instanceof OnlineCommandError ? error : mapJoinError(error);
    }
    try {
      await this.attachRoom(room);
    } catch (error) {
      this.failInitialConnect();
      throw error instanceof OnlineCommandError ? error : mapJoinError(error);
    }
    if (this.disposed) {
      this.dropRoomReference();
      throw new OnlineCommandError('CONNECTION_ERROR', '会话已关闭');
    }
    this.autoReconnectEnabled = true;
    this.connectionState = 'connected';
    this.rebuildSnapshot();
  }

  async reconnect(roomCode: string, reconnectToken: string): Promise<void> {
    this.assertCanConnect();
    const normalizedCode = normalizeRoomCode(roomCode);
    if (!isValidRoomCode(normalizedCode)) {
      throw new OnlineCommandError(
        'INVALID_ROOM_CODE',
        '房间码必须为 6 位字母数字（不含 I/O/0/1）',
      );
    }
    if (typeof reconnectToken !== 'string' || reconnectToken.length === 0) {
      this.failReconnect(
        new OnlineCommandError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_FALLBACK_MESSAGE),
        normalizedCode,
      );
    }
    this.connectionState = 'connecting';
    this.snapshot = { ...this.snapshot, roomCode: normalizedCode, connectionState: 'connecting' };
    this.notify();
    const client = new Client(this.serverUrl);
    let room: RoomLike;
    try {
      room = (await client.joinById(normalizedCode, {
        reconnectToken,
        protocolVersion: PROTOCOL_VERSION,
      })) as unknown as RoomLike;
    } catch (error) {
      this.failReconnect(this.normalizeReconnectError(error), normalizedCode);
    }
    try {
      await this.attachRoom(room);
    } catch (error) {
      this.failReconnect(this.normalizeReconnectError(error), normalizedCode);
    }
    if (this.disposed) {
      this.dropRoomReference();
      throw new OnlineCommandError('CONNECTION_ERROR', '会话已关闭');
    }
    this.autoReconnectEnabled = true;
    this.connectionState = 'connected';
    if (!this.rebuildSnapshot()) {
      this.failReconnect(
        new OnlineCommandError('CONNECTION_ERROR', '无法读取房间状态'),
        normalizedCode,
      );
    }
  }

  async leaveRoom(): Promise<void> {
    if (this.room === null) {
      this.dispose();
      return;
    }
    if (this.connectionState === 'connected') {
      try {
        await this.requestCommand({ type: 'leaveRoom' }, false);
      } catch {
        // 即便请求失败也主动断开连接，由服务端 onLeave 兜底释放座位
      }
    }
    await this.closeRoom(true);
  }

  async dissolveRoom(): Promise<void> {
    if (
      this.room === null ||
      this.disposed ||
      this.connectionState !== 'connected' ||
      this.snapshot.status === 'closed'
    ) {
      throw new OnlineCommandError('CONNECTION_ERROR', '与房间的连接已断开');
    }
    this.dissolving = true;
    try {
      await this.requestCommand({ type: 'dissolveRoom' }, false);
      if (!this.isClosed()) {
        this.markRoomClosed('host_dissolved');
      }
      await this.closeRoom(true);
    } catch (error) {
      if (this.isClosed()) {
        await this.closeRoom(true);
        return;
      }
      this.dissolving = false;
      throw mapRequestError(error);
    }
  }

  async selectSeat(seat: SeatIndex): Promise<void> {
    await this.requestCommand({ type: 'selectSeat', seat });
  }

  async fillBot(seat: SeatIndex, difficulty: BotDifficulty): Promise<void> {
    await this.requestCommand({ type: 'fillBot', seat, difficulty });
  }

  async clearBot(seat: SeatIndex): Promise<void> {
    await this.requestCommand({ type: 'clearBot', seat });
  }

  async setBotDifficulty(seat: SeatIndex, difficulty: BotDifficulty): Promise<void> {
    await this.requestCommand({ type: 'setBotDifficulty', seat, difficulty });
  }

  async setRuleConfig(ruleConfig: RuleConfig): Promise<void> {
    if (!isValidRuleConfig(ruleConfig)) {
      throw new OnlineCommandError('INVALID_RULE_CONFIG', '规则配置不合法');
    }
    await this.requestCommand({
      type: 'setRuleConfig',
      ruleConfig: {
        minFan: ruleConfig.minFan as 0 | 4 | 8,
        allowRobbingKong: ruleConfig.allowRobbingKong,
      },
    });
  }

  async setNickname(name: string): Promise<void> {
    await this.requestCommand({ type: 'renameHuman', name });
  }

  async startGame(): Promise<void> {
    await this.requestCommand({ type: 'startGame' });
  }

  async submitHumanAction(action: Action): Promise<void> {
    await this.requestCommand({ type: 'submitGameAction', action });
  }

  async returnToLobby(): Promise<void> {
    await this.requestCommand({ type: 'returnToLobby' });
  }

  async transferHost(seat: SeatIndex): Promise<void> {
    await this.requestCommand({ type: 'transferHost', seat });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.intentionalLeave = true;
    this.autoReconnectEnabled = false;
    this.dissolving = false;
    this.stopReconnectLoop();
    this.rejectWaiters(new OnlineCommandError('CONNECTION_ERROR', '房间已关闭'));
    this.rejectReadyWaiters(new Error('房间已关闭'));
    this.reconnectToken = null;
    clearResumeSession(this.resumeStorage);
    const room = this.room;
    this.room = null;
    if (room !== null) {
      void Promise.resolve(room.leave()).catch(() => {});
    }
    this.listeners.clear();
  }

  private assertCanConnect(): void {
    if (this.disposed) {
      throw new OnlineCommandError('CONNECTION_ERROR', '会话已关闭');
    }
    if (this.room !== null) {
      throw new OnlineCommandError('INVALID_STATE', '已经在房间内');
    }
  }

  private validateName(name: string): string {
    const normalized = normalizeName(name);
    if (!isValidName(normalized)) {
      throw new OnlineCommandError('INVALID_NAME', '昵称需为 1–16 个字符且不能包含控制字符');
    }
    return normalized;
  }

  private async attachRoom(room: RoomLike): Promise<void> {
    if (this.disposed) {
      void Promise.resolve(room.leave()).catch(() => {});
      throw new OnlineCommandError('CONNECTION_ERROR', '会话已关闭');
    }
    this.room = room;
    this.stateReady = false;
    if (room.reconnection !== undefined) {
      try {
        room.reconnection.enabled = false;
      } catch {
        // 忽略 SDK 重连配置异常，应用层仍会处理断线
      }
    }
    room.onStateChange(() => {
      if (this.room !== room || this.disposed) return;
      if (this.connectionState === 'closed' || this.connectionState === 'expired') return;
      this.rebuildSnapshot();
    });
    room.onLeave(() => {
      if (this.room !== room || this.intentionalLeave || this.disposed) return;
      if (this.connectionState === 'closed') return;
      this.handleUnexpectedDisconnect(room);
    });
    if (typeof room.onDrop === 'function') {
      room.onDrop(() => {
        if (this.room !== room || this.intentionalLeave || this.disposed) return;
        if (this.connectionState === 'closed') return;
        this.handleUnexpectedDisconnect(room);
      });
    }
    room.onError(() => {
      // 命令错误通过 request 回执返回；连接级错误由 onDrop/onLeave 进入重连流程。
    });
    if (typeof room.onMessage === 'function') {
      room.onMessage(ROOM_PROTOCOL_MESSAGES.event, (payload) => {
        if (this.room !== room || this.disposed) return;
        if (
          typeof payload === 'object' &&
          payload !== null &&
          (payload as { type?: unknown }).type === 'roomClosed'
        ) {
          const rawReason = (payload as { reason?: unknown }).reason;
          const reason: OnlineClosedReason =
            rawReason === 'abandoned'
              ? 'abandoned'
              : rawReason === 'lobby_timeout'
                ? 'lobby_timeout'
                : 'host_dissolved';
          this.markRoomClosed(reason);
        }
      });
    }

    this.rebuildSnapshot();
    if (!this.stateReady) {
      await new Promise<void>((resolve, reject) => {
        const waiter = {
          resolve,
          reject,
          timer: setTimeout(() => {
            this.readyWaiters = this.readyWaiters.filter((item) => item !== waiter);
            reject(new OnlineCommandError('REQUEST_TIMEOUT', '等待房间初始状态超时'));
          }, INITIAL_STATE_TIMEOUT_MS),
        };
        this.readyWaiters.push(waiter);
      });
    }
    if (this.disposed) {
      throw new OnlineCommandError('CONNECTION_ERROR', '会话已关闭');
    }
    if (this.room !== room) {
      throw new OnlineCommandError('CONNECTION_ERROR', '与房间的连接已断开');
    }
  }

  private failInitialConnect(): void {
    this.cleanupFailedRoom();
    this.connectionState = 'idle';
    this.snapshot = { ...this.snapshot, connectionState: 'idle' };
    this.notify();
  }

  private failReconnect(error: OnlineCommandError, roomCode: string): never {
    this.cleanupFailedRoom();
    this.connectionState = error.code === 'RECONNECT_EXPIRED' ? 'expired' : 'idle';
    this.snapshot = {
      ...this.snapshot,
      roomCode,
      connectionState: this.connectionState,
    };
    this.notify();
    throw error;
  }

  private normalizeReconnectError(error: unknown): OnlineCommandError {
    const mapped = error instanceof OnlineCommandError ? error : mapJoinError(error);
    if (
      mapped.code === 'RECONNECT_EXPIRED' ||
      mapped.code === 'ROOM_NOT_FOUND' ||
      mapped.code === 'ROOM_CLOSED' ||
      (error instanceof Error && error.message.includes('重连'))
    ) {
      return new OnlineCommandError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_FALLBACK_MESSAGE);
    }
    return mapped;
  }

  private cleanupFailedRoom(): void {
    this.autoReconnectEnabled = false;
    this.dissolving = false;
    this.stopReconnectLoop();
    this.rejectWaiters(new OnlineCommandError('CONNECTION_ERROR', '连接已失败'));
    this.rejectReadyWaiters(new Error('连接已失败'));
    this.reconnectToken = null;
    clearResumeSession(this.resumeStorage);
    const room = this.room;
    this.room = null;
    this.stateReady = false;
    if (room !== null) {
      void Promise.resolve(room.leave()).catch(() => {});
    }
  }

  private dropRoomReference(): void {
    const room = this.room;
    this.room = null;
    this.stateReady = false;
    if (room !== null) {
      void Promise.resolve(room.leave()).catch(() => {});
    }
  }

  private async closeRoom(intentional: boolean): Promise<void> {
    if (intentional) {
      this.intentionalLeave = true;
      this.autoReconnectEnabled = false;
      this.dissolving = false;
      this.stopReconnectLoop();
      this.reconnectToken = null;
      clearResumeSession(this.resumeStorage);
    }
    const room = this.room;
    this.room = null;
    this.stateReady = false;
    this.rejectWaiters(new OnlineCommandError('CONNECTION_ERROR', '已离开房间'));
    this.rejectReadyWaiters(new Error('已离开房间'));
    if (room !== null) {
      try {
        await room.leave();
      } catch {
        // 连接可能已断开
      }
    }
    this.connectionState = 'closed';
    this.snapshot = { ...this.snapshot, connectionState: 'closed' };
    this.notify();
  }

  private markRoomClosed(reason: OnlineClosedReason | null): void {
    if (this.disposed) return;
    const wasClosed = this.connectionState === 'closed';
    const previousReason = this.snapshot.closedReason;
    this.autoReconnectEnabled = false;
    this.dissolving = false;
    this.stopReconnectLoop();
    this.rejectWaiters(new OnlineCommandError('CONNECTION_ERROR', '房间已关闭'));
    this.rejectReadyWaiters(new Error('房间已关闭'));
    this.reconnectToken = null;
    clearResumeSession(this.resumeStorage);
    this.connectionState = 'closed';
    const next: OnlineRoomSnapshot = {
      ...this.snapshot,
      status: 'closed',
      connectionState: 'closed',
    };
    if (reason !== null) {
      next.closedReason = reason;
    } else if (previousReason !== undefined) {
      next.closedReason = previousReason;
    }
    const changed =
      !wasClosed || this.snapshot.status !== 'closed' || next.closedReason !== previousReason;
    this.snapshot = next;
    if (changed) this.notify();
  }

  private handleUnexpectedDisconnect(room: RoomLike): void {
    if (
      this.disposed ||
      this.intentionalLeave ||
      this.room !== room ||
      this.connectionState === 'closed' ||
      this.snapshot.status === 'closed'
    ) {
      return;
    }
    this.room = null;
    this.stateReady = false;
    this.rejectWaiters(new OnlineCommandError('CONNECTION_ERROR', '与房间的连接已断开'));
    this.rejectReadyWaiters(new Error('与房间的连接已断开'));
    if (this.dissolving) {
      this.markRoomClosed('host_dissolved');
      return;
    }
    if (this.reconnectLoopActive) return;
    if (
      !this.autoReconnectEnabled ||
      this.reconnectToken === null ||
      this.reconnectToken.length === 0 ||
      !isValidRoomCode(this.snapshot.roomCode)
    ) {
      this.connectionState = 'disconnected';
      this.snapshot = { ...this.snapshot, connectionState: 'disconnected' };
      this.notify();
      return;
    }
    this.reconnectLoopActive = true;
    this.reconnectAttemptCount = 0;
    this.reconnectDeadline = Date.now() + this.reconnectTimeoutMs;
    this.connectionState = 'reconnecting';
    this.snapshot = { ...this.snapshot, connectionState: 'reconnecting' };
    this.notify();
    this.scheduleNextReconnectAttempt();
  }

  private isClosed(): boolean {
    return this.connectionState === 'closed';
  }

  private stopReconnectLoop(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectLoopActive = false;
    this.reconnectAttemptCount = 0;
    this.reconnectDeadline = null;
  }

  private scheduleNextReconnectAttempt(): void {
    if (!this.reconnectLoopActive || this.disposed || this.intentionalLeave) return;
    const now = Date.now();
    const deadline = this.reconnectDeadline;
    if (deadline === null || now >= deadline) {
      this.finishReconnectExpired();
      return;
    }
    const delay = computeReconnectDelay(this.reconnectAttemptCount);
    this.reconnectAttemptCount += 1;
    const wait = Math.min(delay, Math.max(0, deadline - now));
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
    }
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.attemptReconnect();
    }, wait);
  }

  private async attemptReconnect(): Promise<void> {
    if (this.disposed || this.intentionalLeave || !this.reconnectLoopActive) return;
    if (this.connectionState === 'closed' || this.connectionState === 'expired') return;
    const now = Date.now();
    const deadline = this.reconnectDeadline;
    if (deadline === null || now >= deadline) {
      this.finishReconnectExpired();
      return;
    }
    const code = this.snapshot.roomCode;
    const token = this.reconnectToken;
    if (!isValidRoomCode(code) || token === null || token.length === 0) {
      this.finishReconnectExpired();
      return;
    }
    const client = new Client(this.serverUrl);
    let room: RoomLike;
    try {
      room = (await client.joinById(code, {
        reconnectToken: token,
        protocolVersion: PROTOCOL_VERSION,
      })) as unknown as RoomLike;
    } catch (error) {
      if (this.disposed || this.intentionalLeave || !this.reconnectLoopActive) return;
      const mapped = mapJoinError(error);
      if (
        mapped.code === 'RECONNECT_EXPIRED' ||
        mapped.code === 'ROOM_NOT_FOUND' ||
        mapped.code === 'ROOM_CLOSED'
      ) {
        this.finishReconnectExpired();
        return;
      }
      this.scheduleNextReconnectAttempt();
      return;
    }
    if (this.disposed || this.intentionalLeave || !this.reconnectLoopActive || this.isClosed()) {
      void Promise.resolve(room.leave()).catch(() => {});
      return;
    }
    try {
      await this.attachRoom(room);
    } catch (error) {
      if (this.room === room) {
        this.room = null;
        this.stateReady = false;
      }
      void Promise.resolve(room.leave()).catch(() => {});
      if (this.disposed || this.intentionalLeave || !this.reconnectLoopActive) return;
      if (error instanceof Error && error.message.includes('重连')) {
        this.finishReconnectExpired();
        return;
      }
      if (error instanceof OnlineCommandError && error.code === 'REQUEST_TIMEOUT') {
        // 握手已成功时服务端可能已轮换令牌，旧令牌不能安全重试
        this.finishReconnectExpired();
        return;
      }
      this.scheduleNextReconnectAttempt();
      return;
    }
    if (this.disposed || this.intentionalLeave || !this.reconnectLoopActive || this.isClosed()) {
      void Promise.resolve(room.leave()).catch(() => {});
      return;
    }
    this.stopReconnectLoop();
    this.connectionState = 'connected';
    this.rebuildSnapshot();
  }

  private finishReconnectExpired(): void {
    if (this.disposed) return;
    this.autoReconnectEnabled = false;
    this.stopReconnectLoop();
    this.rejectWaiters(
      new OnlineCommandError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_FALLBACK_MESSAGE),
    );
    this.rejectReadyWaiters(new Error(RECONNECT_EXPIRED_FALLBACK_MESSAGE));
    this.reconnectToken = null;
    clearResumeSession(this.resumeStorage);
    this.connectionState = 'expired';
    this.snapshot = { ...this.snapshot, connectionState: 'expired' };
    this.notify();
  }

  private rebuildSnapshot(): boolean {
    const room = this.room;
    if (room === null || this.disposed) return false;
    if (this.connectionState === 'closed' || this.connectionState === 'expired') return false;
    const raw = room.state;
    if (
      raw === undefined ||
      raw === null ||
      typeof raw.code !== 'string' ||
      raw.code.length === 0
    ) {
      return false;
    }
    const status =
      raw.status === 'playing' || raw.status === 'settled' || raw.status === 'closed'
        ? raw.status
        : 'lobby';
    if (status === 'closed') {
      this.markRoomClosed(null);
      return true;
    }
    const privateEntries = toArrayLike<RawPrivateView>(raw.privateViews);
    const ownEntry = privateEntries.find(
      (entry) =>
        typeof entry.seat === 'number' &&
        Number.isInteger(entry.seat) &&
        typeof entry.json === 'string',
    );
    if (ownEntry === undefined) return false;

    const playerView = parsePlayerView(ownEntry.json as string);
    const hostSeat = isSeatIndexValue(raw.hostSeat) ? raw.hostSeat : 0;
    const humanSeat = isSeatIndexValue(ownEntry.seat) ? ownEntry.seat : 0;
    const nextDealerSeat = isSeatIndexValue(raw.nextDealerSeat) ? raw.nextDealerSeat : 0;
    const seats = parseSeats(toArrayLike<RawSeat>(raw.seats));
    const round = typeof raw.round === 'number' ? raw.round : 0;
    const ruleConfig = parseRuleConfigSnapshot(raw);
    const handHistory = parseHandHistoryJson(raw.handHistoryJson);
    const turnDeadlineAt =
      typeof raw.turnDeadlineAt === 'number' &&
      Number.isFinite(raw.turnDeadlineAt) &&
      raw.turnDeadlineAt > 0
        ? raw.turnDeadlineAt
        : 0;
    const turnTimeoutMs =
      typeof raw.turnTimeoutMs === 'number' &&
      Number.isInteger(raw.turnTimeoutMs) &&
      raw.turnTimeoutMs > 0
        ? raw.turnTimeoutMs
        : DEFAULT_TURN_TIMEOUT_MS;
    const revision = typeof raw.revision === 'number' ? raw.revision : 0;
    const awaitingHuman =
      status === 'playing' &&
      playerView !== null &&
      Array.isArray(playerView.legalActions) &&
      playerView.legalActions.length > 0;
    const roomCode = raw.code || room.roomId;
    const rawToken = typeof ownEntry.reconnectToken === 'string' ? ownEntry.reconnectToken : '';
    if (rawToken.length > 0) {
      this.reconnectToken = rawToken;
      if (isValidRoomCode(normalizeRoomCode(roomCode))) {
        saveResumeSession(
          { roomCode: normalizeRoomCode(roomCode), reconnectToken: rawToken },
          this.resumeStorage,
        );
      }
    }

    const nextSnapshot: OnlineRoomSnapshot = {
      status,
      hostSeat,
      humanSeat,
      seats,
      round,
      nextDealerSeat,
      ruleConfig,
      playerView,
      awaitingHuman,
      handHistory,
      turnTimer:
        status === 'playing' && turnDeadlineAt > 0 && playerView !== null
          ? { seat: playerView.currentSeat, deadlineAt: turnDeadlineAt, timeoutMs: turnTimeoutMs }
          : null,
      roomCode,
      connectionState: this.connectionState,
      turnDeadlineAt,
      turnTimeoutMs,
      revision,
    };
    const wasReady = this.stateReady;
    this.stateReady = true;
    this.snapshot = nextSnapshot;
    if (!wasReady && this.readyWaiters.length > 0) {
      const waiters = this.readyWaiters;
      this.readyWaiters = [];
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.resolve();
      }
    }
    this.resolveRevisionWaiters();
    this.notify();
    return true;
  }

  private resolveRevisionWaiters(): void {
    for (const waiter of [...this.revisionWaiters]) {
      if (this.snapshot.revision >= waiter.revision) {
        this.revisionWaiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve();
      }
    }
  }

  private rejectWaiters(error: Error): void {
    for (const waiter of [...this.revisionWaiters]) {
      this.revisionWaiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  private rejectReadyWaiters(error: Error): void {
    const waiters = this.readyWaiters;
    this.readyWaiters = [];
    for (const waiter of waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
    }
  }

  private async requestCommand(command: RoomCommand, waitRevision = true): Promise<void> {
    const room = this.room;
    if (room === null || this.disposed || this.connectionState !== 'connected') {
      throw new OnlineCommandError(
        this.connectionState === 'expired' ? 'RECONNECT_EXPIRED' : 'CONNECTION_ERROR',
        this.connectionState === 'expired'
          ? RECONNECT_EXPIRED_FALLBACK_MESSAGE
          : '与房间的连接已断开',
      );
    }
    const requestId = createRequestId();
    let rawAck: unknown;
    try {
      rawAck = await room.request(
        ROOM_PROTOCOL_MESSAGES.command,
        { requestId, command },
        { timeout: REQUEST_TIMEOUT_MS },
      );
    } catch (error) {
      const mapped = mapRequestError(error);
      if (mapped.code === 'CONNECTION_ERROR') {
        if (
          this.room === room &&
          !this.disposed &&
          !this.dissolving &&
          this.autoReconnectEnabled &&
          this.connectionState === 'connected'
        ) {
          this.handleUnexpectedDisconnect(room);
        }
      }
      throw mapped;
    }
    if (typeof rawAck !== 'object' || rawAck === null) {
      throw new OnlineCommandError('CONNECTION_ERROR', '服务器响应格式不合法');
    }
    const ack = rawAck as {
      requestId?: unknown;
      ok?: unknown;
      revision?: unknown;
      error?: unknown;
    };
    if (ack.requestId !== requestId || typeof ack.ok !== 'boolean') {
      throw new OnlineCommandError('CONNECTION_ERROR', '服务器响应格式不合法');
    }
    if (ack.ok === false) {
      const error = ack.error as { code?: unknown; message?: unknown } | undefined;
      if (error === undefined || !isProtocolErrorCode(error.code)) {
        throw new OnlineCommandError('CONNECTION_ERROR', '服务器返回错误格式不合法');
      }
      const message =
        typeof error.message === 'string' && error.message.trim().length > 0
          ? error.message
          : '操作失败';
      throw new OnlineCommandError(error.code, message);
    }
    if (!waitRevision) return;
    if (typeof ack.revision === 'number' && this.snapshot.revision < ack.revision) {
      await this.waitForRevision(ack.revision);
    }
  }

  private waitForRevision(revision: number): Promise<void> {
    if (this.snapshot.revision >= revision) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const waiter: RevisionWaiter = {
        revision,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.revisionWaiters.delete(waiter);
          reject(new OnlineCommandError('REQUEST_TIMEOUT', '等待服务器状态同步超时'));
        }, REVISION_WAIT_TIMEOUT_MS),
      };
      this.revisionWaiters.add(waiter);
    });
  }

  private notifySnapshot(): void {
    this.snapshot = { ...this.snapshot, connectionState: this.connectionState };
    this.notify();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      listener(this.snapshot);
    }
  }
}

export function createOnlineRoomSession(options: OnlineRoomOptions = {}): OnlineRoomSession {
  return new OnlineRoomSessionImpl(options);
}

export type { PublicSeatView };
