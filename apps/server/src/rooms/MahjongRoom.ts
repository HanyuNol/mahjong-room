import { randomInt, randomUUID } from 'node:crypto';
import { Room, type AuthContext, type Client } from '@colyseus/core';
import { StateView } from '@colyseus/schema';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@mahjong/room';
import {
  PROTOCOL_VERSION,
  ROOM_PROTOCOL_MESSAGES,
  type RoomCommandAck,
  type ServerEvent,
} from '@mahjong/protocol';
import {
  OnlineRoomController,
  OnlineRoomError,
  RECONNECT_EXPIRED_MESSAGE,
  type OnlineBotRunner,
  type OnlineRoomControllerOptions,
  type OnlineScheduler,
} from '../online/OnlineRoomController';
import type { CloudRecordStore } from '../account/stores';
import { createInitialRoomState, type MahjongRoomState } from './schema/MahjongRoomState';

export const MAHJONG_ROOM_NAME = 'mahjong';
export const ROOM_CODE_PRESENCE_CHANNEL = '$mahjong_rooms';

export interface MahjongRoomConfig {
  responseTimeoutMs?: number;
  turnTimeoutMs?: number;
  reconnectWindowMs?: number;
  emptyRoomCleanupMs?: number;
  lobbyAutoDissolveMs?: number;
  seedFactory?: () => number;
  playerIdFactory?: () => string;
  tokenFactory?: () => string;
  botRunner?: OnlineBotRunner;
  botDelayMinMs?: number;
  botDelayMaxMs?: number;
  resolveAccountIdFromCookie?: (cookieHeader: string | undefined) => number | null;
  cloudRecordStore?: CloudRecordStore;
  roomInstanceIdFactory?: () => string;
  now?: () => number;
}

interface RoomCreateOptions {
  name?: unknown;
  protocolVersion?: unknown;
  reconnectToken?: unknown;
}

interface ClientAuthData {
  reconnect: boolean;
  name: string;
  token: string | null;
  accountId: number | null;
}

function messageFromError(error: unknown): string {
  if (error instanceof OnlineRoomError) return error.message;
  if (error instanceof Error && error.message.length > 0) return error.message;
  return '操作失败';
}

export class MahjongRoom extends Room<{ state: MahjongRoomState }> {
  override maxClients = 4;
  override autoDispose = false;
  override state = createInitialRoomState();
  private controller!: OnlineRoomController;
  private roomCode = '';
  private disconnectScheduled = false;
  private readonly droppedSessions = new Set<string>();
  private readonly slotBySession = new Map<string, number>();
  private readonly sessionBySlot = new Map<number, string>();
  private readonly roomConfig: MahjongRoomConfig;

  constructor(config: MahjongRoomConfig = {}) {
    super();
    this.roomConfig = config;
  }

  override messages = {
    [ROOM_PROTOCOL_MESSAGES.command]: (client: Client, payload: unknown): RoomCommandAck => {
      const ack = this.controller.handleCommand(client.sessionId, payload);
      this.syncState();
      return ack;
    },
  };

  override async onCreate(): Promise<void> {
    const code = await this.generateUniqueRoomCode();
    this.roomCode = code;
    this.roomId = code;
    this.state.code = code;
    await this.setPrivate(true);

    const scheduler: OnlineScheduler = {
      setTimeout: (callback, ms) => this.clock.setTimeout(callback, ms),
      clearTimeout: (handle) => {
        if (
          typeof handle === 'object' &&
          handle !== null &&
          'clear' in handle &&
          typeof (handle as { clear?: unknown }).clear === 'function'
        ) {
          (handle as { clear: () => void }).clear();
        }
      },
    };

    const controllerOptions: OnlineRoomControllerOptions = {
      code,
      scheduler,
      onChange: () => this.syncState(),
      onEvent: (event: ServerEvent) => this.broadcastServerEvent(event),
      onDisposeRequested: () => this.scheduleDisconnect(),
    };
    if (this.roomConfig.responseTimeoutMs !== undefined) {
      controllerOptions.responseTimeoutMs = this.roomConfig.responseTimeoutMs;
    }
    if (this.roomConfig.turnTimeoutMs !== undefined) {
      controllerOptions.turnTimeoutMs = this.roomConfig.turnTimeoutMs;
    }
    if (this.roomConfig.reconnectWindowMs !== undefined) {
      controllerOptions.reconnectWindowMs = this.roomConfig.reconnectWindowMs;
    }
    if (this.roomConfig.emptyRoomCleanupMs !== undefined) {
      controllerOptions.emptyRoomCleanupMs = this.roomConfig.emptyRoomCleanupMs;
    }
    if (this.roomConfig.seedFactory !== undefined) {
      controllerOptions.seedFactory = this.roomConfig.seedFactory;
    }
    if (this.roomConfig.playerIdFactory !== undefined) {
      controllerOptions.playerIdFactory = this.roomConfig.playerIdFactory;
    }
    if (this.roomConfig.tokenFactory !== undefined) {
      controllerOptions.tokenFactory = this.roomConfig.tokenFactory;
    }
    if (this.roomConfig.botRunner !== undefined) {
      controllerOptions.botRunner = this.roomConfig.botRunner;
    }
    if (this.roomConfig.botDelayMinMs !== undefined) {
      controllerOptions.botDelayMinMs = this.roomConfig.botDelayMinMs;
    }
    if (this.roomConfig.botDelayMaxMs !== undefined) {
      controllerOptions.botDelayMaxMs = this.roomConfig.botDelayMaxMs;
    }
    if (this.roomConfig.lobbyAutoDissolveMs !== undefined) {
      controllerOptions.lobbyAutoDissolveMs = this.roomConfig.lobbyAutoDissolveMs;
    }
    if (this.roomConfig.cloudRecordStore !== undefined) {
      controllerOptions.cloudRecordStore = this.roomConfig.cloudRecordStore;
    }
    if (this.roomConfig.now !== undefined) {
      controllerOptions.now = this.roomConfig.now;
    }
    controllerOptions.roomInstanceId = this.roomConfig.roomInstanceIdFactory?.() ?? randomUUID();
    this.controller = new OnlineRoomController(controllerOptions);
  }

  override onAuth(_client: Client, options: unknown, context?: AuthContext): ClientAuthData {
    const createOptions = (options ?? {}) as RoomCreateOptions;
    if (
      createOptions.protocolVersion !== undefined &&
      createOptions.protocolVersion !== PROTOCOL_VERSION
    ) {
      throw new Error('客户端协议版本不兼容，请刷新页面');
    }
    try {
      if (createOptions.reconnectToken !== undefined) {
        if (typeof createOptions.reconnectToken !== 'string') {
          throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
        }
        const preview = this.controller.previewReconnect(createOptions.reconnectToken);
        return {
          reconnect: true,
          name: preview.name,
          token: createOptions.reconnectToken,
          accountId: null,
        };
      }
      const preview = this.controller.previewJoin(createOptions.name);
      let cookieHeader: string | undefined;
      try {
        cookieHeader = context?.headers?.get('cookie') ?? undefined;
      } catch {
        cookieHeader = undefined;
      }
      const accountId = this.roomConfig.resolveAccountIdFromCookie?.(cookieHeader) ?? null;
      return { reconnect: false, name: preview.name, token: null, accountId };
    } catch (error) {
      throw new Error(messageFromError(error));
    }
  }

  override onJoin(client: Client, options: unknown, auth?: unknown): void {
    const authData = (auth ?? null) as ClientAuthData | null;
    const createOptions = (options ?? {}) as RoomCreateOptions;
    const name = authData?.name ?? createOptions.name;
    const slot = this.allocateSlot(client.sessionId);
    if (slot === null) {
      throw new Error('房间已满，没有空座');
    }

    const privateView = this.state.privateViews[slot]!;
    privateView.seat = -1;
    privateView.json = 'null';
    privateView.reconnectToken = '';
    client.view = new StateView();
    client.view.add(privateView);

    try {
      if (authData?.reconnect === true) {
        if (typeof authData.token !== 'string') {
          throw new OnlineRoomError('RECONNECT_EXPIRED', RECONNECT_EXPIRED_MESSAGE);
        }
        this.controller.reconnect(client.sessionId, authData.token);
      } else {
        this.controller.join(client.sessionId, name, authData?.accountId ?? null);
      }
    } catch (error) {
      this.releaseSlot(client.sessionId);
      client.view?.dispose();
      client.view = undefined as unknown as StateView;
      throw new Error(messageFromError(error));
    }
    this.syncState();
  }

  override onDrop(client: Client): void {
    const sessionId = client.sessionId;
    this.droppedSessions.add(sessionId);
    this.releaseClientSlot(client);
    this.controller.disconnect(sessionId);
    this.syncState();
  }

  override onLeave(client: Client): void {
    const sessionId = client.sessionId;
    if (this.droppedSessions.delete(sessionId)) {
      this.syncState();
      return;
    }
    this.releaseClientSlot(client);
    this.controller.leave(sessionId);
    this.syncState();
  }

  override async onDispose(): Promise<void> {
    this.controller.dispose();
    this.droppedSessions.clear();
    await this.presence.srem(ROOM_CODE_PRESENCE_CHANNEL, this.roomCode);
  }

  private scheduleDisconnect(): void {
    if (this.disconnectScheduled) return;
    this.disconnectScheduled = true;
    this.clock.setTimeout(() => {
      void this.disconnect();
    }, 120);
  }

  private releaseClientSlot(client: Client): void {
    const slot = this.slotBySession.get(client.sessionId);
    if (slot === undefined) return;
    this.releaseSlot(client.sessionId);
    client.view?.dispose();
    client.view = undefined as unknown as StateView;
  }

  private allocateSlot(sessionId: string): number | null {
    for (let slot = 0; slot < 4; slot += 1) {
      if (!this.sessionBySlot.has(slot)) {
        this.sessionBySlot.set(slot, sessionId);
        this.slotBySession.set(sessionId, slot);
        return slot;
      }
    }
    return null;
  }

  private releaseSlot(sessionId: string): void {
    const slot = this.slotBySession.get(sessionId);
    if (slot === undefined) return;
    this.slotBySession.delete(sessionId);
    if (this.sessionBySlot.get(slot) === sessionId) {
      this.sessionBySlot.delete(slot);
    }
  }

  private async generateUniqueRoomCode(): Promise<string> {
    const existing = new Set<string>(await this.presence.smembers(ROOM_CODE_PRESENCE_CHANNEL));
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      let code = '';
      for (let index = 0; index < ROOM_CODE_LENGTH; index += 1) {
        code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
      }
      if (existing.has(code)) continue;
      await this.presence.sadd(ROOM_CODE_PRESENCE_CHANNEL, code);
      return code;
    }
    throw new Error('生成房间码失败');
  }

  private syncState(): void {
    const publicState = this.controller.getPublicState();
    if (publicState === null) return;
    this.state.code = publicState.code;
    this.state.status = publicState.status;
    this.state.hostSeat = publicState.hostSeat;
    this.state.round = publicState.round;
    this.state.nextDealerSeat = publicState.nextDealerSeat;
    this.state.ruleMinFan = publicState.ruleConfig.minFan;
    this.state.ruleAllowRobbingKong = publicState.ruleConfig.allowRobbingKong;
    this.state.turnDeadlineAt = publicState.turnDeadlineAt;
    this.state.turnTimeoutMs = publicState.turnTimeoutMs;
    this.state.handHistoryJson = JSON.stringify(this.controller.getHandHistory());
    this.state.revision = publicState.revision;

    for (let seatIndex = 0; seatIndex < 4; seatIndex += 1) {
      const source = publicState.seats[seatIndex]!;
      const target = this.state.seats[seatIndex]!;
      target.kind = source.kind;
      if (source.kind === 'empty') {
        target.name = '';
        target.connected = false;
        target.difficulty = '';
      } else if (source.kind === 'human') {
        target.name = source.name;
        target.connected = source.connected;
        target.difficulty = '';
      } else {
        target.name = source.name;
        target.connected = false;
        target.difficulty = source.difficulty;
      }
    }

    for (let slot = 0; slot < 4; slot += 1) {
      const entry = this.state.privateViews[slot]!;
      const sessionId = this.sessionBySlot.get(slot);
      if (sessionId === undefined) {
        entry.seat = -1;
        entry.json = 'null';
        entry.reconnectToken = '';
        continue;
      }
      const seat = this.controller.getSeatForSession(sessionId);
      if (seat === null) {
        entry.seat = -1;
        entry.json = 'null';
        entry.reconnectToken = '';
        continue;
      }
      entry.seat = seat;
      entry.json = this.controller.getViewJsonForSeat(seat);
      entry.reconnectToken = this.controller.getReconnectTokenForSession(sessionId);
    }
  }

  private broadcastServerEvent(event: ServerEvent): void {
    (this.broadcast as (type: string, payload: unknown) => void)(
      ROOM_PROTOCOL_MESSAGES.event,
      event,
    );
  }
}

/** 创建带服务器配置的房间子类，供 defineRoom(createMahjongRoomClass(config)) 使用。 */
export function createMahjongRoomClass(config: MahjongRoomConfig = {}): typeof MahjongRoom {
  return class ConfiguredMahjongRoom extends MahjongRoom {
    constructor() {
      super(config);
    }
  };
}
