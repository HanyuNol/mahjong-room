import { randomBytes, randomUUID } from 'node:crypto';
import { fallbackAction, handleBotRequest, type BotRequest, type BotResponse } from '@mahjong/ai';
import {
  getPlayerView,
  type Action,
  type PlayerView,
  type RuleConfig,
  type SeatIndex,
} from '@mahjong/core';
import {
  isValidName,
  normalizeName,
  RoomRuleError,
  assertValidRoomState,
  autoDiscard as roomAutoDiscard,
  autoPassClaim as roomAutoPassClaim,
  clearBot as roomClearBot,
  createRoom,
  dissolveRoom as roomDissolveRoom,
  fillBot as roomFillBot,
  joinRoom as roomJoinRoom,
  leaveRoom as roomLeaveRoom,
  renameHuman as roomRenameHuman,
  returnToLobby as roomReturnToLobby,
  selectSeat as roomSelectSeat,
  setBotDifficulty as roomSetBotDifficulty,
  setHumanConnected as roomSetHumanConnected,
  setRuleConfig as roomSetRuleConfig,
  startGame as roomStartGame,
  submitGameAction as roomSubmitGameAction,
  transferHost as roomTransferHost,
  type BotDifficulty,
  type RoomActionResult,
  type RoomActor,
  type RoomState,
} from '@mahjong/room';
import {
  isWireAction,
  parseRoomCommand,
  type HandSeatSummary,
  type HandSeatSummaries,
  type OnlineHandRecord,
  type ProtocolErrorCode,
  type ProtocolErrorPayload,
  type PublicRoomView,
  type PublicSeatView,
  type PublicSeatsView,
  type RoomCommand,
  type RoomCommandAck,
  type ServerEvent,
} from '@mahjong/protocol';
import type { CloudHandInput, CloudRecordStore } from '../account/stores';

export const DEFAULT_RESPONSE_TIMEOUT_MS = 15_000;
export const DEFAULT_TURN_TIMEOUT_MS = 20_000;
export const DEFAULT_BOT_DELAY_MIN_MS = 1_000;
export const DEFAULT_BOT_DELAY_MAX_MS = 10_000;
export const DEFAULT_RECONNECT_WINDOW_MS = 300_000;
export const DEFAULT_EMPTY_ROOM_CLEANUP_MS = 300_000;
export const DEFAULT_LOBBY_AUTO_DISSOLVE_MS = 600_000;
export const MAX_ROOM_HAND_HISTORY = 100;
export const BOT_DEADLINE_MS = 300;
export const RECONNECT_EXPIRED_MESSAGE = '重连已过期或令牌无效，请重新加入房间';
const BOT_SEED_SALT = 0x9e3779b1;
const SEAT_INDICES: readonly SeatIndex[] = [0, 1, 2, 3];
const MAX_SEEN_REQUESTS_PER_SESSION = 128;

export class OnlineRoomError extends Error {
  readonly code: ProtocolErrorCode;

  constructor(code: ProtocolErrorCode, message: string) {
    super(message);
    this.name = 'OnlineRoomError';
    this.code = code;
  }
}

export interface OnlineScheduler {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface OnlineBotRunner {
  request(request: BotRequest): BotResponse | Promise<BotResponse>;
}

export interface OnlineRoomControllerOptions {
  code: string;
  responseTimeoutMs?: number;
  turnTimeoutMs?: number;
  reconnectWindowMs?: number;
  emptyRoomCleanupMs?: number;
  lobbyAutoDissolveMs?: number;
  seedFactory?: () => number;
  playerIdFactory?: () => string;
  tokenFactory?: () => string;
  scheduler?: OnlineScheduler;
  botRunner?: OnlineBotRunner;
  /** 人机行动随机延迟范围（毫秒，含端点）；默认 1000–10000。 */
  botDelayMinMs?: number;
  botDelayMaxMs?: number;
  botDelayRandom?: () => number;
  cloudRecordStore?: CloudRecordStore;
  roomInstanceId?: string;
  now?: () => number;
  onChange?: () => void;
  onEvent?: (event: ServerEvent) => void;
  onDisposeRequested?: (
    reason: 'host_dissolved' | 'abandoned' | 'lobby_timeout' | 'closed',
  ) => void;
}

export interface OnlineJoinPreview {
  name: string;
  seat: SeatIndex | null;
}

export interface OnlineReconnectPreview {
  name: string;
  seat: SeatIndex;
}

export interface OnlineReconnectResult {
  seat: SeatIndex;
  token: string;
}

const defaultScheduler: OnlineScheduler = {
  setTimeout(callback, ms) {
    return setTimeout(callback, ms);
  },
  clearTimeout(handle) {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

const defaultBotRunner: OnlineBotRunner = {
  request(request) {
    return handleBotRequest(request);
  },
};

function defaultSeedFactory(): number {
  return randomBytes(4).readUInt32BE(0);
}

function defaultPlayerIdFactory(): string {
  return randomUUID();
}

function defaultTokenFactory(): string {
  return randomBytes(24).toString('base64url');
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} 必须为正整数毫秒`);
  }
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} 必须为非负整数毫秒`);
  }
}

function translateError(error: unknown): OnlineRoomError {
  if (error instanceof OnlineRoomError) return error;
  if (error instanceof RoomRuleError) {
    return new OnlineRoomError(error.code, error.message);
  }
  if (error instanceof Error) {
    return new OnlineRoomError('ILLEGAL_ACTION', error.message || '操作失败');
  }
  return new OnlineRoomError('ILLEGAL_ACTION', '操作失败');
}

function errorPayload(error: unknown): ProtocolErrorPayload {
  const translated = translateError(error);
  return { code: translated.code, message: translated.message };
}

function runRoomAction(action: () => RoomActionResult): RoomActionResult {
  try {
    return action();
  } catch (error) {
    throw translateError(error);
  }
}

function normalizeJoinName(rawName: unknown): string {
  if (typeof rawName !== 'string') {
    throw new OnlineRoomError('INVALID_NAME', '昵称需为 1–16 个字符且不能包含控制字符');
  }
  const normalized = normalizeName(rawName);
  if (!isValidName(normalized)) {
    throw new OnlineRoomError('INVALID_NAME', '昵称需为 1–16 个字符且不能包含控制字符');
  }
  return normalized;
}

function firstEmptySeat(state: RoomState): SeatIndex | null {
  for (const seat of SEAT_INDICES) {
    if (state.seats[seat].kind === 'empty') return seat;
  }
  return null;
}

function hasHumanName(state: RoomState, name: string): boolean {
  return state.seats.some((seat) => seat.kind === 'human' && seat.name === name);
}

function deriveBotSeed(
  gameSeed: number,
  round: number,
  decisionIndex: number,
  seat: SeatIndex,
): number {
  const seedPart = gameSeed >>> 0;
  const roundPart = Math.imul(round, BOT_SEED_SALT);
  const decisionPart = Math.imul(decisionIndex, 0x85ebca6b);
  const seatPart = Math.imul(seat + 1, 0xc2b2ae35);
  return (seedPart ^ roundPart ^ decisionPart ^ seatPart) >>> 0;
}

function extractBotAction(response: BotResponse | null, requestId: string): Action | null {
  if (response === null || response.requestId !== requestId) return null;
  if (!('action' in response) || response.action === undefined) return null;
  if (!isWireAction(response.action)) return null;
  return response.action as unknown as Action;
}

interface BotDecision {
  seat: SeatIndex;
  view: PlayerView;
  legalActions: Action[];
  difficulty: BotDifficulty;
}

interface JoinMembership {
  seat: SeatIndex;
}

interface PlayerSessionRecord {
  playerId: string;
  token: string | null;
  disconnected: boolean;
  reconnectTimer: unknown | null;
  accountId: number | null;
}

export class OnlineRoomController {
  private readonly code: string;
  private readonly responseTimeoutMs: number;
  private readonly turnTimeoutMs: number;
  private readonly reconnectWindowMs: number;
  private readonly emptyRoomCleanupMs: number;
  private readonly lobbyAutoDissolveMs: number;
  private readonly seedFactory: () => number;
  private readonly playerIdFactory: () => string;
  private readonly tokenFactory: () => string;
  private readonly scheduler: OnlineScheduler;
  private readonly botRunner: OnlineBotRunner;
  private readonly botDelayMinMs: number;
  private readonly botDelayMaxMs: number;
  private readonly botDelayRandom: () => number;
  private readonly cloudRecordStore: CloudRecordStore | null;
  private readonly roomInstanceId: string;
  private readonly now: () => number;
  private readonly onChange: () => void;
  private readonly onEvent: (event: ServerEvent) => void;
  private readonly onDisposeRequested: (
    reason: 'host_dissolved' | 'abandoned' | 'lobby_timeout' | 'closed',
  ) => void;

  private state: RoomState | null = null;
  private readonly sessionToPlayer = new Map<string, string>();
  private readonly playerToSession = new Map<string, string>();
  private readonly players = new Map<string, PlayerSessionRecord>();
  private readonly seenRequests = new Map<string, Set<string>>();
  private readonly handHistory: OnlineHandRecord[] = [];
  private revision = 0;
  private disposed = false;
  private closing = false;
  private disposeRequested = false;
  private decisionCounter = 0;
  private botTimer: unknown = null;
  private botRunning = false;
  private claimTimer: unknown = null;
  private claimKey: string | null = null;
  private turnTimer: unknown = null;
  private turnKey: string | null = null;
  private turnDeadlineAt = 0;
  private emptyRoomCleanupTimer: unknown = null;
  private lobbyTimer: unknown = null;

  constructor(options: OnlineRoomControllerOptions) {
    const timeout = options.responseTimeoutMs ?? DEFAULT_RESPONSE_TIMEOUT_MS;
    assertPositiveInteger(timeout, 'responseTimeoutMs');
    const turnTimeout = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    assertPositiveInteger(turnTimeout, 'turnTimeoutMs');
    const botDelayMin = options.botDelayMinMs ?? DEFAULT_BOT_DELAY_MIN_MS;
    assertNonNegativeInteger(botDelayMin, 'botDelayMinMs');
    const botDelayMax = options.botDelayMaxMs ?? DEFAULT_BOT_DELAY_MAX_MS;
    assertNonNegativeInteger(botDelayMax, 'botDelayMaxMs');
    if (botDelayMin > botDelayMax) {
      throw new RangeError('botDelayMinMs 不能大于 botDelayMaxMs');
    }
    const reconnectWindow = options.reconnectWindowMs ?? DEFAULT_RECONNECT_WINDOW_MS;
    assertPositiveInteger(reconnectWindow, 'reconnectWindowMs');
    const emptyCleanup = options.emptyRoomCleanupMs ?? DEFAULT_EMPTY_ROOM_CLEANUP_MS;
    assertPositiveInteger(emptyCleanup, 'emptyRoomCleanupMs');
    const lobbyTimeout = options.lobbyAutoDissolveMs ?? DEFAULT_LOBBY_AUTO_DISSOLVE_MS;
    assertPositiveInteger(lobbyTimeout, 'lobbyAutoDissolveMs');
    this.code = options.code;
    this.responseTimeoutMs = timeout;
    this.turnTimeoutMs = turnTimeout;
    this.reconnectWindowMs = reconnectWindow;
    this.emptyRoomCleanupMs = emptyCleanup;
    this.lobbyAutoDissolveMs = lobbyTimeout;
    this.seedFactory = options.seedFactory ?? defaultSeedFactory;
    this.playerIdFactory = options.playerIdFactory ?? defaultPlayerIdFactory;
    this.tokenFactory = options.tokenFactory ?? defaultTokenFactory;
    this.scheduler = options.scheduler ?? defaultScheduler;
    this.botRunner = options.botRunner ?? defaultBotRunner;
    this.botDelayMinMs = botDelayMin;
    this.botDelayMaxMs = botDelayMax;
    this.botDelayRandom = options.botDelayRandom ?? Math.random;
    this.cloudRecordStore = options.cloudRecordStore ?? null;
    this.roomInstanceId = options.roomInstanceId ?? randomUUID();
    this.now = options.now ?? (() => Date.now());
    this.onChange = options.onChange ?? (() => {});
    this.onEvent = options.onEvent ?? (() => {});
    this.onDisposeRequested = options.onDisposeRequested ?? (() => {});
  }

  getHandHistory(): OnlineHandRecord[] {
    return this.handHistory.map((record) => JSON.parse(JSON.stringify(record)) as OnlineHandRecord);
  }

  /** 预检加入条件（供 Colyseus onAuth 使用），不修改状态。 */
  previewJoin(rawName: unknown): OnlineJoinPreview {
    const name = normalizeJoinName(rawName);
    if (this.disposed || this.closing) {
      throw new OnlineRoomError('ROOM_CLOSED', '房间已关闭');
    }
    if (this.state === null) {
      return { name, seat: null };
    }
    if (this.state.status === 'closed') {
      throw new OnlineRoomError('ROOM_CLOSED', '房间已关闭');
    }
    if (this.state.status !== 'lobby') {
      throw new OnlineRoomError('ROOM_IN_PROGRESS', '牌局已开始或已结算，无法加入');
    }
    const seat = firstEmptySeat(this.state);
    if (seat === null) {
      throw new OnlineRoomError('ROOM_FULL', '房间已满，没有空座');
    }
    if (hasHumanName(this.state, name)) {
      throw new OnlineRoomError('NAME_TAKEN', '房间内已有同名玩家');
    }
    return { name, seat };
  }

  /** 加入房间：首次加入创建房间并成为房主（座位 0），后续自动坐最小空座。 */
  join(sessionId: string, rawName: unknown, accountId: number | null = null): JoinMembership {
    if (this.disposed || this.closing) {
      throw new OnlineRoomError('ROOM_CLOSED', '房间已关闭');
    }
    if (this.sessionToPlayer.has(sessionId)) {
      throw new OnlineRoomError('ALREADY_SEATED', '该连接已经在房间内');
    }
    const preview = this.previewJoin(rawName);
    const playerId = this.playerIdFactory();
    const token = this.tokenFactory();

    if (this.state === null) {
      const created = runRoomAction(() => ({
        state: createRoom({
          code: this.code,
          hostPlayerId: playerId,
          hostName: preview.name,
          hostSeat: 0,
        }),
        events: [],
      }));
      this.sessionToPlayer.set(sessionId, playerId);
      this.playerToSession.set(playerId, sessionId);
      this.players.set(playerId, {
        playerId,
        token,
        disconnected: false,
        reconnectTimer: null,
        accountId,
      });
      this.commitState(created.state);
      return { seat: 0 };
    }

    if (preview.seat === null) {
      throw new OnlineRoomError('ROOM_FULL', '房间已满，没有空座');
    }
    const result = runRoomAction(() =>
      roomJoinRoom(this.state!, {
        playerId,
        name: preview.name,
        seat: preview.seat!,
      }),
    );
    this.sessionToPlayer.set(sessionId, playerId);
    this.playerToSession.set(playerId, sessionId);
    this.players.set(playerId, {
      playerId,
      token,
      disconnected: false,
      reconnectTimer: null,
      accountId,
    });
    this.commitResult(result);
    return { seat: preview.seat };
  }

  /** 永久离开（主动离开/consented 关闭）：释放座位并清除重连令牌与计时器。 */
  leave(sessionId: string): void {
    if (this.disposed) return;
    const playerId = this.sessionToPlayer.get(sessionId);
    if (playerId === undefined) return;
    this.sessionToPlayer.delete(sessionId);
    this.playerToSession.delete(playerId);
    this.seenRequests.delete(sessionId);
    this.removePlayerRecord(playerId);
    const state = this.state;
    if (state === null || state.status === 'closed') {
      this.onChange();
      return;
    }
    const result = runRoomAction(() => roomLeaveRoom(state, playerId));
    this.commitState(result.state);
  }

  /**
   * 非自愿断线：保留房间座位与令牌，标记 connected=false 并开始重连窗口计时。
   * 不调用 room.leaveRoom（玩家仍留在房间内等待重连）。
   */
  disconnect(sessionId: string): void {
    if (this.disposed || this.closing) return;
    const playerId = this.sessionToPlayer.get(sessionId);
    if (playerId === undefined) return;
    this.sessionToPlayer.delete(sessionId);
    this.playerToSession.delete(playerId);
    this.seenRequests.delete(sessionId);
    const state = this.state;
    const record = this.players.get(playerId);
    if (state === null || state.status === 'closed' || record === undefined) {
      this.onChange();
      return;
    }
    if (record.disconnected) return;
    record.disconnected = true;
    this.clearPlayerReconnectTimer(record);
    record.reconnectTimer = this.scheduler.setTimeout(() => {
      record.reconnectTimer = null;
      this.expirePlayer(playerId);
    }, this.reconnectWindowMs);
    const result = runRoomAction(() => roomSetHumanConnected(state, playerId, false));
    this.commitResult(result);
  }

  /** 预检重连令牌（供 Colyseus onAuth 使用）。 */
  previewReconnect(token: unknown): OnlineReconnectPreview {
    const matched = this.matchReconnectToken(token);
    const seat = this.findHumanSeatForPlayer(matched.playerId);
    if (seat === null) {
      throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
    }
    const occupant = this.state!.seats[seat];
    if (occupant.kind !== 'human') {
      throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
    }
    return { name: occupant.name, seat };
  }

  /** 用有效重连令牌把新会话绑定回原 playerId/座位，并轮换令牌。 */
  reconnect(sessionId: string, token: unknown): OnlineReconnectResult {
    if (this.disposed || this.closing) {
      throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
    }
    const matched = this.matchReconnectToken(token);
    const { playerId, record } = matched;
    const seat = this.findHumanSeatForPlayer(playerId);
    if (seat === null || this.state === null) {
      throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
    }
    const oldSession = this.playerToSession.get(playerId);
    if (oldSession !== undefined) {
      this.sessionToPlayer.delete(oldSession);
      this.seenRequests.delete(oldSession);
    }
    this.clearPlayerReconnectTimer(record);
    const newToken = this.tokenFactory();
    record.token = newToken;
    record.disconnected = false;
    this.sessionToPlayer.set(sessionId, playerId);
    this.playerToSession.set(playerId, sessionId);
    // 重连到当前出牌回合时获得一个完整出牌倒计时。
    if (this.turnTimer !== null) {
      this.scheduler.clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.turnKey = null;
    const result = runRoomAction(() => roomSetHumanConnected(this.state!, playerId, true));
    this.commitResult(result);
    if (this.currentClaimPlan() !== null) {
      // 重连成功者获得完整响应窗口，不再按断线前的旧截止时间被自动过。
      if (this.claimTimer !== null) {
        this.scheduler.clearTimeout(this.claimTimer);
        this.claimTimer = null;
      }
      this.claimKey = null;
      this.syncClaimTimer();
    }
    return { seat, token: newToken };
  }

  /** 当前会话可见的私有重连令牌（只供适配层写入本人 StateView 私有字段）。 */
  getReconnectTokenForSession(sessionId: string): string {
    const playerId = this.sessionToPlayer.get(sessionId);
    if (playerId === undefined) return '';
    const record = this.players.get(playerId);
    if (record === undefined || record.disconnected || record.token === null) return '';
    return record.token;
  }

  handleCommand(sessionId: string, raw: unknown): RoomCommandAck {
    const rawRequestId =
      typeof raw === 'object' &&
      raw !== null &&
      typeof (raw as { requestId?: unknown }).requestId === 'string'
        ? (raw as { requestId: string }).requestId
        : '';
    if (
      typeof raw !== 'object' ||
      raw === null ||
      typeof rawRequestId !== 'string' ||
      rawRequestId.length === 0 ||
      rawRequestId.length > 128
    ) {
      return {
        requestId: rawRequestId,
        ok: false,
        error: { code: 'INVALID_REQUEST', message: '请求格式不合法' },
      };
    }

    if (this.disposed || this.closing) {
      return this.errorAck(rawRequestId, 'ROOM_CLOSED', '房间已关闭');
    }
    const playerId = this.sessionToPlayer.get(sessionId);
    if (playerId === undefined) {
      return this.errorAck(rawRequestId, 'PLAYER_NOT_FOUND', '玩家不在房间内');
    }
    if (this.seenRequests.has(sessionId) && this.seenRequests.get(sessionId)!.has(rawRequestId)) {
      return this.errorAck(rawRequestId, 'DUPLICATE_REQUEST', '重复的请求编号');
    }
    this.recordRequestId(sessionId, rawRequestId);

    const command = parseRoomCommand((raw as { command?: unknown }).command);
    if (command === null) {
      return this.errorAck(rawRequestId, 'INVALID_REQUEST', '命令格式不合法');
    }

    try {
      this.executeCommand(sessionId, playerId, command);
      return { requestId: rawRequestId, ok: true, revision: this.revision };
    } catch (error) {
      const payload = errorPayload(error);
      return { requestId: rawRequestId, ok: false, error: payload };
    }
  }

  getPublicState(): PublicRoomView | null {
    if (this.state === null) return null;
    const seats = SEAT_INDICES.map((seat): PublicSeatView => {
      const occupant = this.state!.seats[seat];
      switch (occupant.kind) {
        case 'empty':
          return { kind: 'empty' };
        case 'human':
          return { kind: 'human', name: occupant.name, connected: occupant.connected };
        case 'bot':
          return { kind: 'bot', name: occupant.name, difficulty: occupant.difficulty };
      }
    }) as PublicSeatsView;
    return {
      code: this.state.code,
      status: this.state.status,
      hostSeat: this.state.hostSeat ?? -1,
      seats,
      round: this.state.round,
      nextDealerSeat: this.state.nextDealerSeat,
      ruleConfig: {
        minFan: this.state.ruleConfig.minFan as 0 | 4 | 8,
        allowRobbingKong: this.state.ruleConfig.allowRobbingKong,
      },
      turnDeadlineAt: this.turnDeadlineAt,
      turnTimeoutMs: this.turnTimeoutMs,
      revision: this.revision,
    };
  }

  getTurnDeadlineAt(): number {
    return this.turnDeadlineAt;
  }

  getTurnTimeoutMs(): number {
    return this.turnTimeoutMs;
  }

  getSeatForSession(sessionId: string): SeatIndex | null {
    const playerId = this.sessionToPlayer.get(sessionId);
    if (playerId === undefined || this.state === null) return null;
    for (const seat of SEAT_INDICES) {
      const occupant = this.state.seats[seat];
      if (occupant.kind === 'human' && occupant.playerId === playerId) {
        return seat;
      }
    }
    return null;
  }

  getViewJsonForSeat(seat: SeatIndex): string {
    if (this.state === null || this.state.game === null) return 'null';
    const occupant = this.state.seats[seat];
    if (occupant.kind !== 'human') return 'null';
    return JSON.stringify(getPlayerView(this.state.game, seat));
  }

  getSeatCount(): number {
    return this.sessionToPlayer.size;
  }

  isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closing = true;
    this.clearScheduledTimers();
    this.players.clear();
    this.sessionToPlayer.clear();
    this.playerToSession.clear();
    this.seenRequests.clear();
  }

  private errorAck(requestId: string, code: ProtocolErrorCode, message: string): RoomCommandAck {
    return { requestId, ok: false, error: { code, message } };
  }

  private recordRequestId(sessionId: string, requestId: string): void {
    let seen = this.seenRequests.get(sessionId);
    if (seen === undefined) {
      seen = new Set<string>();
      this.seenRequests.set(sessionId, seen);
    }
    seen.add(requestId);
    while (seen.size > MAX_SEEN_REQUESTS_PER_SESSION) {
      const oldest = seen.values().next().value;
      if (oldest === undefined) break;
      seen.delete(oldest);
    }
  }

  private executeCommand(sessionId: string, playerId: string, command: RoomCommand): void {
    const state = this.state;
    if (state === null) {
      throw new OnlineRoomError('INVALID_STATE', '房间尚未创建');
    }
    switch (command.type) {
      case 'selectSeat': {
        this.commitResult(
          runRoomAction(() => roomSelectSeat(state, playerId, command.seat as SeatIndex)),
        );
        return;
      }
      case 'renameHuman': {
        this.commitResult(runRoomAction(() => roomRenameHuman(state, playerId, command.name)));
        return;
      }
      case 'fillBot': {
        this.commitResult(
          runRoomAction(() =>
            roomFillBot(
              state,
              playerId,
              command.seat as SeatIndex,
              command.difficulty as BotDifficulty,
            ),
          ),
        );
        return;
      }
      case 'clearBot': {
        this.commitResult(
          runRoomAction(() => roomClearBot(state, playerId, command.seat as SeatIndex)),
        );
        return;
      }
      case 'setBotDifficulty': {
        this.commitResult(
          runRoomAction(() =>
            roomSetBotDifficulty(
              state,
              playerId,
              command.seat as SeatIndex,
              command.difficulty as BotDifficulty,
            ),
          ),
        );
        return;
      }
      case 'setRuleConfig': {
        const ruleConfig: RuleConfig = {
          minFan: command.ruleConfig.minFan,
          allowMultipleWinners: false,
          allowRobbingKong: command.ruleConfig.allowRobbingKong,
        };
        this.commitResult(runRoomAction(() => roomSetRuleConfig(state, playerId, ruleConfig)));
        return;
      }
      case 'transferHost': {
        this.commitResult(
          runRoomAction(() => roomTransferHost(state, playerId, command.seat as SeatIndex)),
        );
        return;
      }
      case 'startGame': {
        const seed = this.seedFactory();
        this.commitResult(runRoomAction(() => roomStartGame(state, playerId, seed)));
        return;
      }
      case 'returnToLobby': {
        this.commitResult(runRoomAction(() => roomReturnToLobby(state, playerId)));
        return;
      }
      case 'leaveRoom': {
        const result = runRoomAction(() => roomLeaveRoom(state, playerId));
        this.sessionToPlayer.delete(sessionId);
        this.playerToSession.delete(playerId);
        this.seenRequests.delete(sessionId);
        this.removePlayerRecord(playerId);
        this.commitState(result.state);
        return;
      }
      case 'dissolveRoom': {
        const result = runRoomAction(() => roomDissolveRoom(state, playerId));
        this.commitState(
          result.state,
          [{ type: 'roomClosed', reason: 'host_dissolved' }],
          'host_dissolved',
        );
        return;
      }
      case 'submitGameAction': {
        const action = command.action as unknown as Action;
        this.commitResult(
          runRoomAction(() => roomSubmitGameAction(state, { kind: 'human', playerId }, action)),
        );
        return;
      }
    }
  }

  private commitResult(result: RoomActionResult): void {
    this.commitState(result.state);
  }

  private commitState(
    nextState: RoomState,
    events: ServerEvent[] = [],
    closedReason: 'host_dissolved' | 'lobby_timeout' | null = null,
  ): void {
    const previousStatus = this.state?.status ?? null;
    this.state = nextState;
    if (nextState.status !== 'closed') {
      assertValidRoomState(nextState);
    }
    if (previousStatus !== 'settled' && nextState.status === 'settled') {
      this.recordSettledHand(nextState);
    }
    this.revision += 1;
    this.syncClaimTimer();
    this.syncTurnTimer();
    this.scheduleBotPump();
    this.syncEmptyRoomCleanup();
    this.syncLobbyTimer(previousStatus);
    this.resyncOfflinePlayerTimers(previousStatus, nextState.status);
    this.onChange();
    for (const event of events) {
      this.onEvent(event);
    }
    if (nextState.status === 'closed') {
      this.clearScheduledTimers();
      this.clearPlayerRecords();
      this.requestDispose(closedReason ?? 'closed');
    }
  }

  private recordSettledHand(state: RoomState): void {
    const game = state.game;
    const settlement = game?.settlement ?? null;
    if (game === null || settlement === null) return;
    const seats = SEAT_INDICES.map((seat): HandSeatSummary => {
      const occupant = state.seats[seat];
      if (occupant.kind === 'human') return { kind: 'human', name: occupant.name };
      if (occupant.kind === 'bot') {
        return { kind: 'bot', name: occupant.name, difficulty: occupant.difficulty };
      }
      return { kind: 'empty' };
    }) as HandSeatSummaries;
    const playedAt = new Date(this.now()).toISOString();
    const record: OnlineHandRecord = {
      round: state.round,
      playedAt,
      ruleConfig: { ...state.ruleConfig },
      dealerSeat: game.dealerSeat,
      settlement: JSON.parse(JSON.stringify(settlement)) as OnlineHandRecord['settlement'],
      seats,
      scores: [...game.scores] as [number, number, number, number],
    };
    this.handHistory.push(record);
    if (this.handHistory.length > MAX_ROOM_HAND_HISTORY) {
      this.handHistory.splice(0, this.handHistory.length - MAX_ROOM_HAND_HISTORY);
    }
    if (this.cloudRecordStore === null) return;
    const inputs: CloudHandInput[] = [];
    for (const seat of SEAT_INDICES) {
      const occupant = state.seats[seat];
      if (occupant.kind !== 'human') continue;
      const player = this.players.get(occupant.playerId);
      if (player === undefined || player.accountId === null) continue;
      inputs.push({
        accountId: player.accountId,
        roomInstanceId: this.roomInstanceId,
        roomCode: state.code,
        round: record.round,
        seat,
        playedAt,
        ruleConfig: { ...record.ruleConfig },
        hand: record,
      });
    }
    if (inputs.length === 0) return;
    try {
      this.cloudRecordStore.appendHandRecords(inputs);
    } catch {
      // 云端战绩写入失败不阻塞在线牌局结算
      console.error('[account] 在线对局战绩写入失败');
    }
  }

  private syncLobbyTimer(previousStatus: RoomState['status'] | null): void {
    if (this.closing || this.disposed) return;
    const state = this.state;
    if (state === null || state.status !== 'lobby') {
      if (this.lobbyTimer !== null) {
        this.scheduler.clearTimeout(this.lobbyTimer);
        this.lobbyTimer = null;
      }
      return;
    }
    if (previousStatus === 'lobby' && this.lobbyTimer !== null) {
      return;
    }
    if (this.lobbyTimer !== null) {
      this.scheduler.clearTimeout(this.lobbyTimer);
      this.lobbyTimer = null;
    }
    this.lobbyTimer = this.scheduler.setTimeout(() => {
      this.lobbyTimer = null;
      this.handleLobbyAutoDissolve();
    }, this.lobbyAutoDissolveMs);
  }

  private handleLobbyAutoDissolve(): void {
    if (this.disposed || this.closing) return;
    const state = this.state;
    if (state === null || state.status !== 'lobby') return;
    const hostSeat = state.hostSeat;
    if (hostSeat === null) return;
    const host = state.seats[hostSeat];
    if (host.kind !== 'human') return;
    const result = runRoomAction(() => roomDissolveRoom(state, host.playerId));
    this.commitState(
      result.state,
      [{ type: 'roomClosed', reason: 'lobby_timeout' }],
      'lobby_timeout',
    );
  }

  private clearPlayerReconnectTimer(record: PlayerSessionRecord): void {
    if (record.reconnectTimer !== null) {
      this.scheduler.clearTimeout(record.reconnectTimer);
      record.reconnectTimer = null;
    }
  }

  private removePlayerRecord(playerId: string): void {
    const record = this.players.get(playerId);
    if (record === undefined) return;
    this.clearPlayerReconnectTimer(record);
    this.players.delete(playerId);
  }

  private clearPlayerRecords(): void {
    for (const record of this.players.values()) {
      this.clearPlayerReconnectTimer(record);
    }
    this.players.clear();
  }

  private clearScheduledTimers(): void {
    if (this.botTimer !== null) {
      this.scheduler.clearTimeout(this.botTimer);
      this.botTimer = null;
    }
    if (this.claimTimer !== null) {
      this.scheduler.clearTimeout(this.claimTimer);
      this.claimTimer = null;
    }
    if (this.turnTimer !== null) {
      this.scheduler.clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    if (this.emptyRoomCleanupTimer !== null) {
      this.scheduler.clearTimeout(this.emptyRoomCleanupTimer);
      this.emptyRoomCleanupTimer = null;
    }
    if (this.lobbyTimer !== null) {
      this.scheduler.clearTimeout(this.lobbyTimer);
      this.lobbyTimer = null;
    }
    for (const record of this.players.values()) {
      this.clearPlayerReconnectTimer(record);
    }
    this.claimKey = null;
    this.turnKey = null;
    this.turnDeadlineAt = 0;
  }

  private countConnectedHumans(): number {
    if (this.state === null) return 0;
    return this.state.seats.filter((seat) => seat.kind === 'human' && seat.connected).length;
  }

  private syncEmptyRoomCleanup(): void {
    if (this.closing || this.disposed) return;
    const state = this.state;
    if (state === null || state.status === 'closed') {
      if (this.emptyRoomCleanupTimer !== null) {
        this.scheduler.clearTimeout(this.emptyRoomCleanupTimer);
        this.emptyRoomCleanupTimer = null;
      }
      return;
    }
    if (this.countConnectedHumans() > 0) {
      if (this.emptyRoomCleanupTimer !== null) {
        this.scheduler.clearTimeout(this.emptyRoomCleanupTimer);
        this.emptyRoomCleanupTimer = null;
      }
      return;
    }
    if (this.emptyRoomCleanupTimer !== null) return;
    this.emptyRoomCleanupTimer = this.scheduler.setTimeout(() => {
      this.emptyRoomCleanupTimer = null;
      if (this.disposed || this.closing) return;
      if (this.state === null || this.state.status === 'closed') return;
      if (this.countConnectedHumans() > 0) return;
      this.onEvent({ type: 'roomClosed', reason: 'abandoned' });
      this.requestDispose('abandoned');
    }, this.emptyRoomCleanupMs);
  }

  private requestDispose(
    reason: 'host_dissolved' | 'abandoned' | 'lobby_timeout' | 'closed',
  ): void {
    if (this.disposed || this.disposeRequested) return;
    this.disposeRequested = true;
    this.closing = true;
    this.clearScheduledTimers();
    this.clearPlayerRecords();
    this.onDisposeRequested(reason);
  }

  private matchReconnectToken(token: unknown): { playerId: string; record: PlayerSessionRecord } {
    if (typeof token !== 'string' || token.length === 0) {
      throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
    }
    const state = this.state;
    if (this.disposed || this.closing || state === null || state.status === 'closed') {
      throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
    }
    for (const [playerId, record] of this.players) {
      // 允许新连接凭当前令牌接管旧连接（页面刷新/网络半开时旧会话可能尚未标记离线）；
      // 成功后令牌立即轮换，旧令牌与旧会话同时失效。
      if (record.token !== null && record.token === token) {
        return { playerId, record };
      }
    }
    throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
  }

  private findHumanSeatForPlayer(playerId: string): SeatIndex | null {
    if (this.state === null) return null;
    for (const seat of SEAT_INDICES) {
      const occupant = this.state.seats[seat];
      if (occupant.kind === 'human' && occupant.playerId === playerId) return seat;
    }
    return null;
  }

  private expirePlayer(playerId: string): void {
    if (this.disposed || this.closing) return;
    const record = this.players.get(playerId);
    if (record === undefined || !record.disconnected) return;
    const state = this.state;
    if (state === null || state.status === 'closed') {
      this.removePlayerRecord(playerId);
      return;
    }
    if (state.status === 'playing') {
      // 对局中保留离线座位与重连令牌（房间存活期间可随时重连）；不自动转人机/代打。
      return;
    }
    this.removePlayerRecord(playerId);
    try {
      const result = runRoomAction(() => roomLeaveRoom(state, playerId));
      this.commitResult(result);
    } catch {
      // 玩家可能已被其他清理路径移除
    }
  }

  /** 对局结束回到 settled/lobby 时，给已离线且无计时器的玩家重新一个完整重连窗口。 */
  private resyncOfflinePlayerTimers(
    previousStatus: RoomState['status'] | null,
    nextStatus: RoomState['status'],
  ): void {
    if (this.closing || this.disposed) return;
    if (previousStatus !== 'playing') return;
    if (nextStatus !== 'settled' && nextStatus !== 'lobby') return;
    for (const [playerId, record] of this.players) {
      if (!record.disconnected || record.reconnectTimer !== null) continue;
      if (this.findHumanSeatForPlayer(playerId) === null) continue;
      record.reconnectTimer = this.scheduler.setTimeout(() => {
        record.reconnectTimer = null;
        this.expirePlayer(playerId);
      }, this.reconnectWindowMs);
    }
  }

  private turnKeyForState(state: RoomState): string | null {
    if (state.status !== 'playing' || state.game === null) return null;
    const game = state.game;
    if (game.phase !== 'discard') return null;
    const occupant = state.seats[game.currentSeat];
    if (occupant.kind !== 'human') return null;
    return `${game.currentSeat}:${game.actionSeq}:${game.discards.length}`;
  }

  private clearTurnTimer(): void {
    if (this.turnTimer !== null) {
      this.scheduler.clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.turnKey = null;
    this.turnDeadlineAt = 0;
  }

  private syncTurnTimer(): void {
    if (this.closing || this.disposed) {
      this.clearTurnTimer();
      return;
    }
    const state = this.state;
    const key = state === null ? null : this.turnKeyForState(state);
    if (state === null || key === null) {
      this.clearTurnTimer();
      return;
    }
    if (this.turnKey === key && this.turnTimer !== null) return;
    if (this.turnTimer !== null) {
      this.scheduler.clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.turnKey = key;
    this.turnDeadlineAt = this.now() + this.turnTimeoutMs;
    this.turnTimer = this.scheduler.setTimeout(() => {
      this.handleTurnTimeout(key);
    }, this.turnTimeoutMs);
  }

  private handleTurnTimeout(key: string): void {
    this.turnTimer = null;
    if (this.disposed || this.closing) return;
    const state = this.state;
    if (state === null || state.status !== 'playing' || state.game === null) return;
    if (this.turnKeyForState(state) !== key) return;
    if (state.game.phase !== 'discard') return;
    const seat = state.game.currentSeat;
    try {
      const result = runRoomAction(() => roomAutoDiscard(state, seat));
      this.commitResult(result);
    } catch (error) {
      console.error(
        `[online] 出牌回合超时自动打出失败：${error instanceof Error ? error.message : 'unknown'}`,
      );
      this.clearTurnTimer();
      this.onChange();
    }
  }

  private currentClaimPlan(): { key: string } | null {
    const state = this.state;
    if (
      this.disposed ||
      state === null ||
      state.status !== 'playing' ||
      state.game === null ||
      state.game.phase !== 'claim'
    ) {
      return null;
    }
    const pending = state.game.pendingClaims;
    if (pending === null) return null;
    const hasUnrespondedHuman = pending.eligibleSeats.some((seat) => {
      const occupant = state.seats[seat];
      return occupant.kind === 'human' && pending.responses[seat] === null;
    });
    if (!hasUnrespondedHuman) return null;
    const key = `${pending.kind}:${pending.tile}:${pending.fromSeat}:${pending.discardIndex ?? ''}:${pending.meldIndex ?? ''}:${state.game.discards.length}`;
    return { key };
  }

  private syncClaimTimer(): void {
    const plan = this.currentClaimPlan();
    if (plan === null) {
      if (this.claimTimer !== null) {
        this.scheduler.clearTimeout(this.claimTimer);
        this.claimTimer = null;
      }
      this.claimKey = null;
      return;
    }
    if (this.claimKey === plan.key && this.claimTimer !== null) {
      return;
    }
    if (this.claimTimer !== null) {
      this.scheduler.clearTimeout(this.claimTimer);
    }
    this.claimKey = plan.key;
    const key = plan.key;
    this.claimTimer = this.scheduler.setTimeout(() => {
      this.claimTimer = null;
      this.handleClaimTimeout(key);
    }, this.responseTimeoutMs);
  }

  private handleClaimTimeout(key: string): void {
    if (this.disposed) return;
    const plan = this.currentClaimPlan();
    if (plan === null || plan.key !== key) return;

    const initial = this.state;
    if (initial === null) return;
    let nextState = initial;
    const passedSeats: SeatIndex[] = [];
    const attempted = new Set<SeatIndex>();

    for (;;) {
      const game = nextState.game;
      if (game === null || nextState.status !== 'playing' || game.phase !== 'claim') break;
      const pending = game.pendingClaims;
      if (pending === null) break;
      const currentKey = `${pending.kind}:${pending.tile}:${pending.fromSeat}:${pending.discardIndex ?? ''}:${pending.meldIndex ?? ''}:${game.discards.length}`;
      if (currentKey !== key) break;
      const target = SEAT_INDICES.find((seat) => {
        if (attempted.has(seat)) return false;
        const occupant = nextState.seats[seat];
        if (occupant.kind !== 'human') return false;
        return pending.eligibleSeats.includes(seat) && pending.responses[seat] === null;
      });
      if (target === undefined) break;
      attempted.add(target);
      try {
        const result = roomAutoPassClaim(nextState, target);
        nextState = result.state;
        passedSeats.push(target);
      } catch {
        // 已被处理的座位跳过，继续尝试其他未响应真人。
      }
    }

    if (passedSeats.length > 0) {
      const events: ServerEvent[] = passedSeats.map((seat) => ({ type: 'claimTimeout', seat }));
      this.commitState(nextState);
      for (const event of events) {
        this.onEvent(event);
      }
      return;
    }
    this.claimKey = null;
    this.syncClaimTimer();
  }

  private findNextBotDecision(): BotDecision | null {
    const state = this.state;
    if (this.disposed || state === null || state.status !== 'playing' || state.game === null) {
      return null;
    }
    for (const seat of SEAT_INDICES) {
      const occupant = state.seats[seat];
      if (occupant.kind !== 'bot') continue;
      const view = getPlayerView(state.game, seat);
      if (view.legalActions.length === 0) continue;
      return {
        seat,
        view,
        legalActions: view.legalActions,
        difficulty: occupant.difficulty,
      };
    }
    return null;
  }

  private nextBotDelayMs(): number {
    const span = this.botDelayMaxMs - this.botDelayMinMs + 1;
    if (span <= 1) return this.botDelayMinMs;
    const raw = this.botDelayRandom();
    const normalized = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999) : 0;
    return this.botDelayMinMs + Math.floor(normalized * span);
  }

  private scheduleBotPump(): void {
    if (this.disposed || this.botRunning || this.botTimer !== null) return;
    if (this.findNextBotDecision() === null) return;
    this.botTimer = this.scheduler.setTimeout(() => {
      this.botTimer = null;
      void this.runBotStep();
    }, this.nextBotDelayMs());
  }

  private async runBotStep(): Promise<void> {
    if (this.disposed || this.botRunning) return;
    const decision = this.findNextBotDecision();
    if (decision === null) return;
    const capturedState = this.state;
    if (capturedState === null || capturedState.game === null) return;
    const game = capturedState.game;

    const decisionIndex = this.decisionCounter;
    this.decisionCounter += 1;
    const request: BotRequest = {
      requestId: `online-${capturedState.round}-${decisionIndex}-${decision.seat}`,
      view: decision.view,
      legalActions: decision.legalActions,
      difficulty: decision.difficulty,
      seed: deriveBotSeed(game.seed, capturedState.round, decisionIndex, decision.seat),
      deadlineMs: BOT_DEADLINE_MS,
      minFan: capturedState.ruleConfig.minFan,
    };

    this.botRunning = true;
    let response: BotResponse | null = null;
    try {
      response = await Promise.resolve().then(() => this.botRunner.request(request));
    } catch {
      response = null;
    }
    this.botRunning = false;

    if (this.disposed) return;
    if (this.state !== capturedState) {
      this.scheduleBotPump();
      return;
    }

    const action = extractBotAction(response, request.requestId);
    let applied = false;
    if (action !== null) {
      try {
        const result = roomSubmitGameAction(
          capturedState,
          { kind: 'bot', seat: decision.seat },
          action,
        );
        this.botRunning = false;
        this.commitResult(result);
        applied = true;
      } catch {
        applied = false;
      }
    }
    if (!applied && this.state === capturedState) {
      try {
        const fallback = fallbackAction(decision.legalActions);
        const result = roomSubmitGameAction(
          capturedState,
          { kind: 'bot', seat: decision.seat },
          fallback,
        );
        this.commitResult(result);
      } catch {
        // 无法应用时停止推进，等待下一次外部状态变化。
      }
    }
    this.scheduleBotPump();
  }
}

export type { RoomActor };
