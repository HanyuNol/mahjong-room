import type { Action, RuleConfig, SeatIndex } from '@mahjong/core';
import type { BotDifficulty } from '@mahjong/room';
import type { OnlineConnectionState, RoomViewSnapshot } from '../ui/types';
import type { ResumeStorageLike } from './resumeStorage';

export type OnlineClosedReason = 'host_dissolved' | 'abandoned' | 'lobby_timeout';

export interface OnlineRoomSnapshot extends RoomViewSnapshot {
  roomCode: string;
  connectionState: OnlineConnectionState;
  /** FR-15：服务端当前真人出牌截止时间（0 表示无倒计时）。 */
  turnDeadlineAt: number;
  turnTimeoutMs: number;
  revision: number;
  closedReason?: OnlineClosedReason;
}

export interface OnlineRoomSession {
  getSnapshot(): OnlineRoomSnapshot;
  subscribe(listener: (snapshot: OnlineRoomSnapshot) => void): () => void;
  createRoom(name: string): Promise<void>;
  joinByCode(code: string, name: string): Promise<void>;
  reconnect(roomCode: string, reconnectToken: string): Promise<void>;
  leaveRoom(): Promise<void>;
  dissolveRoom(): Promise<void>;
  selectSeat(seat: SeatIndex): Promise<void>;
  fillBot(seat: SeatIndex, difficulty: BotDifficulty): Promise<void>;
  clearBot(seat: SeatIndex): Promise<void>;
  setBotDifficulty(seat: SeatIndex, difficulty: BotDifficulty): Promise<void>;
  setRuleConfig(ruleConfig: RuleConfig): Promise<void>;
  setNickname(name: string): Promise<void>;
  startGame(): Promise<void>;
  submitHumanAction(action: Action): Promise<void>;
  returnToLobby(): Promise<void>;
  transferHost(seat: SeatIndex): Promise<void>;
  dispose(): void;
}

export interface OnlineRoomOptions {
  serverUrl?: string;
  resumeStorage?: ResumeStorageLike | null;
  reconnectTimeoutMs?: number;
}
