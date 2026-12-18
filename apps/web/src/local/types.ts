import type { Action, PlayerView, RuleConfig, SeatIndex, SettlementResult } from '@mahjong/core';
import type { BotRequest, BotResponse } from '@mahjong/ai';
import type { BotDifficulty, RoomState } from '@mahjong/room';

export type { BotDifficulty };

export type LocalPublicSeat =
  | { kind: 'empty' }
  | { kind: 'human'; name: string }
  | { kind: 'bot'; botId: string; name: string; difficulty: BotDifficulty };

export type LocalPublicSeats = [LocalPublicSeat, LocalPublicSeat, LocalPublicSeat, LocalPublicSeat];

export type LocalRoomStatus = 'lobby' | 'playing' | 'settled';

export interface LocalRoomSnapshot {
  status: LocalRoomStatus;
  hostSeat: SeatIndex;
  humanSeat: SeatIndex;
  seats: LocalPublicSeats;
  round: number;
  nextDealerSeat: SeatIndex;
  ruleConfig: RuleConfig;
  playerView: PlayerView | null;
  awaitingHuman: boolean;
}

export interface LocalBotRunner {
  request(request: BotRequest, timeoutMs: number): Promise<BotResponse>;
  dispose(): void;
}

export interface LocalStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface ReplayAction {
  seat: SeatIndex;
  action: Action;
}

export interface ReplayBase {
  id: string;
  round: number;
  humanSeat: SeatIndex;
  ruleConfig: RuleConfig;
  seed: number;
  dealerSeat: SeatIndex;
  seats: LocalPublicSeats;
  actions: ReplayAction[];
}

export interface LocalReplayRecord extends ReplayBase {
  replayVersion: 1;
  playedAt: string;
}

export interface ReplayDraft extends ReplayBase {
  startedAt: string;
}

export interface ReplayStore {
  list(): Promise<unknown[]>;
  load(id: string): Promise<unknown>;
  save(record: LocalReplayRecord): Promise<void>;
  clear(): Promise<void>;
}

export interface LocalSaveRecord {
  saveVersion: 1;
  savedAt: string;
  room: RoomState;
  decisionCounter: number;
  recordedRounds: number[];
  replayDraft?: ReplayDraft;
}

export interface LocalSaveStore {
  load(): Promise<unknown>;
  save(record: LocalSaveRecord): Promise<void>;
  clear(): Promise<void>;
}

export interface LocalRoomOptions {
  hostSeat?: SeatIndex;
  storage?: LocalStorageLike | null;
  saveStore?: LocalSaveStore | null;
  replayStore?: ReplayStore | null;
  replayIdFactory?: () => string;
  now?: () => number;
  botTimeoutMs?: number;
  /** 人机行动随机延迟范围（毫秒，含端点）；默认 1000–10000（测试模式 0）。 */
  botDelayMinMs?: number;
  botDelayMaxMs?: number;
  botDelayRandom?: () => number;
  seedFactory?: () => number;
  botRunner?: LocalBotRunner;
}

export interface LocalMatchRecord {
  playedAt: string;
  round: number;
  humanSeat: SeatIndex;
  seats: LocalPublicSeats;
  settlement: SettlementResult;
  scores: [number, number, number, number];
  ruleConfig?: RuleConfig;
}

export interface LocalRoomSession {
  getSnapshot(): LocalRoomSnapshot;
  subscribe(listener: (snapshot: LocalRoomSnapshot) => void): () => void;
  selectSeat(seat: SeatIndex): void;
  fillBot(seat: SeatIndex, difficulty: BotDifficulty): void;
  clearBot(seat: SeatIndex): void;
  setBotDifficulty(seat: SeatIndex, difficulty: BotDifficulty): void;
  setRuleConfig(ruleConfig: RuleConfig): void;
  setNickname(name: string): void;
  startGame(): void;
  submitHumanAction(action: Action): void;
  returnToLobby(): void;
  dispose(): void;
}
