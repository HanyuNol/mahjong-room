import type { PlayerView, RuleConfig, SeatIndex } from '@mahjong/core';
import type { BotDifficulty } from '@mahjong/room';
import type { OnlineHandRecord } from '@mahjong/protocol';

export type RoomViewStatus = 'lobby' | 'playing' | 'settled' | 'closed';

export type UiPublicSeat =
  | { kind: 'empty' }
  | { kind: 'human'; name: string; connected?: boolean }
  | { kind: 'bot'; name: string; difficulty: BotDifficulty };

export type UiPublicSeats = [UiPublicSeat, UiPublicSeat, UiPublicSeat, UiPublicSeat];

export interface TurnTimerView {
  seat: SeatIndex;
  /** 服务端毫秒时间戳；客户端据此计算剩余秒数。 */
  deadlineAt: number;
  timeoutMs: number;
}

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
  /** FR-15：在线真人出牌回合倒计时（本地单机无该字段）。 */
  turnTimer?: TurnTimerView | null;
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
