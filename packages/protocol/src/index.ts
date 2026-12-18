// 在线房间协议类型、命令、回执、错误码与公开状态；本包保持无本地包依赖。

export const PROTOCOL_VERSION = 2;

export const ROOM_PROTOCOL_MESSAGES = {
  command: 'command',
  event: 'event',
} as const;

export type SeatIndex = 0 | 1 | 2 | 3;
export type BotDifficulty = 'easy' | 'normal' | 'hard';
export type RoomStatus = 'lobby' | 'playing' | 'settled' | 'closed';

export type RoomErrorCode =
  | 'INVALID_ROOM_CODE'
  | 'INVALID_NAME'
  | 'NAME_TAKEN'
  | 'ALREADY_SEATED'
  | 'PLAYER_NOT_FOUND'
  | 'NOT_HOST'
  | 'SEAT_TAKEN'
  | 'SEAT_EMPTY'
  | 'INVALID_STATE'
  | 'CANNOT_START'
  | 'ROOM_CLOSED'
  | 'NOT_YOUR_TURN'
  | 'PLAYER_DISCONNECTED'
  | 'ILLEGAL_ACTION'
  | 'INVALID_RULE_CONFIG';

export type ProtocolErrorCode =
  | RoomErrorCode
  | 'INVALID_REQUEST'
  | 'DUPLICATE_REQUEST'
  | 'ROOM_FULL'
  | 'ROOM_IN_PROGRESS'
  | 'ROOM_NOT_FOUND'
  | 'REQUEST_TIMEOUT'
  | 'CONNECTION_ERROR'
  | 'PROTOCOL_VERSION_MISMATCH'
  | 'RECONNECT_EXPIRED';

export interface ProtocolErrorPayload {
  code: ProtocolErrorCode;
  message: string;
}

export type WireAction =
  | { type: 'discard'; tile: string }
  | { type: 'selfHu' }
  | { type: 'selfGang'; gangKind: 'concealed' | 'added'; tile: string }
  | {
      type: 'claim';
      claim:
        | { kind: 'hu' }
        | { kind: 'gang' }
        | { kind: 'peng' }
        | { kind: 'chi'; tiles: [string, string] }
        | { kind: 'pass' };
    };

export interface PublicRuleConfigView {
  minFan: 0 | 4 | 8;
  allowRobbingKong: boolean;
}

export type RoomCommand =
  | { type: 'selectSeat'; seat: number }
  | { type: 'renameHuman'; name: string }
  | { type: 'fillBot'; seat: number; difficulty: string }
  | { type: 'clearBot'; seat: number }
  | { type: 'setBotDifficulty'; seat: number; difficulty: string }
  | { type: 'setRuleConfig'; ruleConfig: PublicRuleConfigView }
  | { type: 'startGame' }
  | { type: 'transferHost'; seat: number }
  | { type: 'returnToLobby' }
  | { type: 'leaveRoom' }
  | { type: 'dissolveRoom' }
  | { type: 'submitGameAction'; action: WireAction };

export interface RoomCommandRequest {
  requestId: string;
  command: RoomCommand;
}

export type RoomCommandAck =
  | { requestId: string; ok: true; revision: number }
  | { requestId: string; ok: false; error: ProtocolErrorPayload };

export interface RoomJoinOptions {
  name?: string;
  protocolVersion?: number;
  reconnectToken?: string;
}

export type PublicSeatView =
  | { kind: 'empty' }
  | { kind: 'human'; name: string; connected: boolean }
  | { kind: 'bot'; name: string; difficulty: BotDifficulty };

export type PublicSeatsView = [PublicSeatView, PublicSeatView, PublicSeatView, PublicSeatView];

export interface PublicRoomView {
  code: string;
  status: RoomStatus;
  /** 无房主（closed）时为 -1。 */
  hostSeat: number;
  seats: PublicSeatsView;
  round: number;
  nextDealerSeat: SeatIndex;
  ruleConfig: PublicRuleConfigView;
  /** 当前真人出牌回合的截止时间（服务端毫秒时间戳；0 表示无倒计时）。 */
  turnDeadlineAt: number;
  turnTimeoutMs: number;
  revision: number;
}

export type HandSeatSummary =
  | { kind: 'empty' }
  | { kind: 'human'; name: string }
  | { kind: 'bot'; name: string; difficulty: BotDifficulty };

export type HandSeatSummaries = [
  HandSeatSummary,
  HandSeatSummary,
  HandSeatSummary,
  HandSeatSummary,
];

export interface HandFanItem {
  id: string;
  name: string;
  fan: number;
}

export interface HandWinSettlement {
  seat: SeatIndex;
  winType: 'self_draw' | 'discard' | 'robbing_kong';
  winningTile: string;
  fromSeat: SeatIndex | null;
  fanItems: HandFanItem[];
  totalFan: number;
  basePoints: number;
  scoreChanges: [number, number, number, number];
}

export interface HandSettlementResult {
  type: 'win' | 'draw';
  winner: HandWinSettlement | null;
  scoreChanges: [number, number, number, number];
  nextDealerSeat: SeatIndex;
}

export interface OnlineHandRecord {
  round: number;
  playedAt: string;
  ruleConfig: {
    minFan: number;
    allowMultipleWinners: boolean;
    allowRobbingKong: boolean;
  };
  dealerSeat: SeatIndex;
  settlement: HandSettlementResult;
  seats: HandSeatSummaries;
  scores: [number, number, number, number];
}

export type RoomClosedReason = 'host_dissolved' | 'abandoned' | 'lobby_timeout';

export type ServerEvent =
  { type: 'claimTimeout'; seat: SeatIndex } | { type: 'roomClosed'; reason: RoomClosedReason };

export function isSeatIndexValue(value: unknown): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function isBotDifficultyValue(value: unknown): value is BotDifficulty {
  return value === 'easy' || value === 'normal' || value === 'hard';
}

export function isPublicRuleConfigView(value: unknown): value is PublicRuleConfigView {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const config = value as Record<string, unknown>;
  const keys = Object.keys(config);
  if (keys.length !== 2 || keys.some((key) => key !== 'minFan' && key !== 'allowRobbingKong')) {
    return false;
  }
  return (
    (config.minFan === 0 || config.minFan === 4 || config.minFan === 8) &&
    typeof config.allowRobbingKong === 'boolean'
  );
}

export function isWireAction(value: unknown): value is WireAction {
  if (typeof value !== 'object' || value === null) return false;
  const action = value as Record<string, unknown>;
  if (action.type === 'discard') {
    return typeof action.tile === 'string';
  }
  if (action.type === 'selfHu') {
    return true;
  }
  if (action.type === 'selfGang') {
    return (
      (action.gangKind === 'concealed' || action.gangKind === 'added') &&
      typeof action.tile === 'string'
    );
  }
  if (action.type === 'claim') {
    if (typeof action.claim !== 'object' || action.claim === null) return false;
    const claim = action.claim as Record<string, unknown>;
    if (
      claim.kind === 'hu' ||
      claim.kind === 'gang' ||
      claim.kind === 'peng' ||
      claim.kind === 'pass'
    ) {
      return true;
    }
    if (claim.kind === 'chi') {
      return (
        Array.isArray(claim.tiles) &&
        claim.tiles.length === 2 &&
        typeof claim.tiles[0] === 'string' &&
        typeof claim.tiles[1] === 'string'
      );
    }
  }
  return false;
}

export function parseRoomCommand(value: unknown): RoomCommand | null {
  if (typeof value !== 'object' || value === null) return null;
  const command = value as Record<string, unknown>;
  switch (command.type) {
    case 'selectSeat':
    case 'clearBot':
    case 'transferHost':
      if (typeof command.seat !== 'number' || !Number.isInteger(command.seat)) return null;
      return { type: command.type, seat: command.seat };
    case 'fillBot':
    case 'setBotDifficulty':
      if (
        typeof command.seat !== 'number' ||
        !Number.isInteger(command.seat) ||
        typeof command.difficulty !== 'string'
      ) {
        return null;
      }
      return { type: command.type, seat: command.seat, difficulty: command.difficulty };
    case 'renameHuman':
      if (typeof command.name !== 'string') return null;
      return { type: 'renameHuman', name: command.name };
    case 'setRuleConfig':
      if (!isPublicRuleConfigView(command.ruleConfig)) return null;
      return {
        type: 'setRuleConfig',
        ruleConfig: {
          minFan: command.ruleConfig.minFan,
          allowRobbingKong: command.ruleConfig.allowRobbingKong,
        },
      };
    case 'startGame':
      return { type: 'startGame' };
    case 'returnToLobby':
      return { type: 'returnToLobby' };
    case 'leaveRoom':
      return { type: 'leaveRoom' };
    case 'dissolveRoom':
      return { type: 'dissolveRoom' };
    case 'submitGameAction':
      if (!isWireAction(command.action)) return null;
      return { type: 'submitGameAction', action: command.action };
    default:
      return null;
  }
}
