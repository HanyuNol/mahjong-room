import type { PlayerView, RuleConfig, SeatIndex } from '@mahjong/core';
import type { BotDifficulty } from '@mahjong/room';
import type { OnlineHandRecord } from '@mahjong/protocol';

export type RoomViewStatus = 'lobby' | 'playing' | 'settled' | 'closed';

export type UiPublicSeat =
  | { kind: 'empty' }
  | { kind: 'human'; name: string; connected?: boolean }
  | { kind: 'bot'; name: string; difficulty: BotDifficulty };

export type UiPublicSeats = [UiPublicSeat, UiPublicSeat, UiPublicSeat, UiPublicSeat];

export interface RoomViewSnapshot {
  status: RoomViewStatus;
  hostSeat: SeatIndex;
  humanSeat: SeatIndex;
  seats: UiPublicSeats;
  round: number;
  nextDealerSeat: SeatIndex;
  ruleConfig: RuleConfig;
  playerView: PlayerView | null;
  awaitingHuman: boolean;
  /** FR-14：在线好友房本房已结算局公开摘要（本地快照无该字段）。 */
  handHistory?: OnlineHandRecord[];
}

export type OnlineConnectionState =
  'idle' | 'connecting' | 'connected' | 'reconnecting' | 'expired' | 'disconnected' | 'closed';

export interface OnlineRoomViewInfo {
  roomCode: string;
  shareLink: string;
  isHost: boolean;
  connectionState: OnlineConnectionState;
  onLeave: () => void | Promise<void>;
  onTransferHost: (seat: SeatIndex) => void | Promise<void>;
  onDissolveRoom?: () => void | Promise<void>;
}
