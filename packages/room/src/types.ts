import type {
  Action,
  GameEvent,
  GameState,
  RuleConfig,
  SeatIndex,
  SettlementResult,
} from '@mahjong/core';

export type RoomStatus = 'lobby' | 'playing' | 'settled' | 'closed';
export type BotDifficulty = 'easy' | 'normal' | 'hard';

export type SeatOccupant =
  | { kind: 'empty' }
  | { kind: 'human'; playerId: string; name: string; connected: boolean }
  | { kind: 'bot'; botId: string; name: string; difficulty: BotDifficulty };

export type RoomSeats = [SeatOccupant, SeatOccupant, SeatOccupant, SeatOccupant];

export interface RoomState {
  code: string;
  status: RoomStatus;
  hostSeat: SeatIndex | null;
  seats: RoomSeats;
  ruleConfig: RuleConfig;
  game: GameState | null;
  round: number;
  nextDealerSeat: SeatIndex;
}

export type RoomActor = { kind: 'human'; playerId: string } | { kind: 'bot'; seat: SeatIndex };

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

export type RoomEvent =
  | { type: 'playerJoined'; seat: SeatIndex; playerId: string; name: string }
  | { type: 'playerMoved'; playerId: string; fromSeat: SeatIndex; toSeat: SeatIndex }
  | { type: 'playerRenamed'; seat: SeatIndex; playerId: string; name: string }
  | { type: 'playerLeft'; seat: SeatIndex; playerId: string }
  | {
      type: 'playerConnectionChanged';
      seat: SeatIndex;
      playerId: string;
      connected: boolean;
    }
  | { type: 'botFilled'; seat: SeatIndex; difficulty: BotDifficulty }
  | { type: 'botCleared'; seat: SeatIndex }
  | { type: 'botDifficultyChanged'; seat: SeatIndex; difficulty: BotDifficulty }
  | { type: 'hostChanged'; fromSeat: SeatIndex; toSeat: SeatIndex }
  | { type: 'ruleConfigChanged'; ruleConfig: RuleConfig }
  | { type: 'gameStarted'; round: number; dealerSeat: SeatIndex }
  | { type: 'handSettled'; settlement: SettlementResult; nextDealerSeat: SeatIndex }
  | { type: 'returnedToLobby'; nextDealerSeat: SeatIndex }
  | { type: 'roomClosed'; reason: 'no-humans' | 'host_dissolved' };

export interface RoomActionResult {
  state: RoomState;
  events: RoomEvent[];
  gameEvents?: GameEvent[];
}

export type { Action, SeatIndex };
