import type { Action, PlayerView } from '@mahjong/core';

export type Difficulty = 'easy' | 'normal' | 'hard';

export interface BotRng {
  /** 返回 [0, maxExclusive) 的确定性随机整数。 */
  nextInt(maxExclusive: number): number;
}

export interface BotContext {
  difficulty: Difficulty;
  rng: BotRng;
  /** 建议决策预算（毫秒）；硬超时由外层运行器控制。 */
  deadlineMs: number;
  /** 当前房间起和门槛（0/4/8）；省略时按标准国标 8 番。 */
  minFan?: number;
}

export interface MahjongBot {
  chooseAction(view: PlayerView, legalActions: readonly Action[], ctx: BotContext): Action;
}

export interface BotRequest {
  requestId: string;
  view: PlayerView;
  legalActions: Action[];
  difficulty: Difficulty;
  seed: number;
  deadlineMs: number;
  minFan: number;
}

export type BotResponse =
  { requestId: string; action: Action } | { requestId: string; error: string; action?: undefined };
