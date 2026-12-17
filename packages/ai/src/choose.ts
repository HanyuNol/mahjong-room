import { DEFAULT_RULE_CONFIG, type Action, type PlayerView } from '@mahjong/core';
import { findLegalAction, isImmediateWin } from './actions';
import { chooseEasyAction } from './easy';
import { fallbackAction } from './fallback';
import { chooseHardAction } from './hard';
import { chooseNormalAction } from './normal';
import type { BotContext, Difficulty, MahjongBot } from './types';

function validateDifficulty(difficulty: unknown): Difficulty {
  if (difficulty !== 'easy' && difficulty !== 'normal' && difficulty !== 'hard') {
    throw new RangeError('不支持的人机难度');
  }
  return difficulty;
}

function resolveMinFan(minFan: unknown): number {
  if (minFan === undefined) return DEFAULT_RULE_CONFIG.minFan;
  if (typeof minFan !== 'number' || !Number.isFinite(minFan) || minFan < 0) {
    throw new RangeError('规则起和门槛不合法');
  }
  return minFan;
}

/** 严格版本：任何计算/校验失败都会抛出，由调用方决定兜底或返回 error。 */
export function chooseActionOrThrow(
  view: PlayerView,
  legalActions: readonly Action[],
  ctx: BotContext,
): Action {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new RangeError('没有合法动作可供选择');
  }
  const difficulty = validateDifficulty(ctx?.difficulty);
  if (legalActions.length === 1) {
    return legalActions[0]!;
  }
  const win = legalActions.find(isImmediateWin);
  if (win) return win;
  if (!ctx.rng || typeof ctx.rng.nextInt !== 'function') {
    throw new TypeError('人机决策缺少确定性随机源');
  }

  const minFan = resolveMinFan(ctx.minFan);
  const candidate =
    difficulty === 'easy'
      ? chooseEasyAction(view, legalActions, ctx.rng)
      : difficulty === 'normal'
        ? chooseNormalAction(view, legalActions, ctx.rng)
        : chooseHardAction(view, legalActions, ctx.rng, ctx.deadlineMs, minFan);
  const legal = findLegalAction(legalActions, candidate);
  if (!legal) {
    throw new Error('人机决策结果不属于当前合法动作');
  }
  return legal;
}

export function chooseAction(
  view: PlayerView,
  legalActions: readonly Action[],
  ctx: BotContext,
): Action {
  if (!Array.isArray(legalActions) || legalActions.length === 0) {
    throw new RangeError('没有合法动作可供选择');
  }
  try {
    return chooseActionOrThrow(view, legalActions, ctx);
  } catch {
    return fallbackAction(legalActions);
  }
}

export function createBot(difficulty: Difficulty): MahjongBot {
  const validDifficulty = validateDifficulty(difficulty);
  return {
    chooseAction(view, legalActions, ctx) {
      return chooseAction(view, legalActions, { ...ctx, difficulty: validDifficulty });
    },
  };
}
