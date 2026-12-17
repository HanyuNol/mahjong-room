import { calculateShanten, type Action, type PlayerView } from '@mahjong/core';
import { isImmediateWin, uniqueDiscardActions } from './actions';
import { getOwnMeldCount, getOwnTiles, removeOneTile } from './evaluate';
import { fallbackAction } from './fallback';
import type { BotRng } from './types';

const SHANTEN_DISCARD_RATE = 60;
const RANDOM_GANG_RATE = 10;
const RANDOM_CLAIM_RATE = 30;

function chooseClaim(legalActions: readonly Action[], rng: BotRng): Action {
  const passAction =
    legalActions.find((action) => action.type === 'claim' && action.claim.kind === 'pass') ?? null;
  const nonPass = legalActions.filter(
    (action) => action.type === 'claim' && action.claim.kind !== 'pass',
  );
  if (nonPass.length > 0 && rng.nextInt(100) < RANDOM_CLAIM_RATE) {
    return nonPass[rng.nextInt(nonPass.length)]!;
  }
  return passAction ?? nonPass[0] ?? fallbackAction(legalActions);
}

function chooseShantenDiscard(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
): Action {
  const discards = uniqueDiscardActions(legalActions);
  const ownTiles = getOwnTiles(view);
  const meldCount = getOwnMeldCount(view);
  const scored = discards.map((action) => {
    const afterDiscard = removeOneTile(ownTiles, action.tile);
    return {
      action,
      shanten: calculateShanten(afterDiscard, meldCount),
    };
  });
  const minShanten = Math.min(...scored.map((item) => item.shanten));
  const tied = scored.filter((item) => item.shanten === minShanten);
  return (tied[rng.nextInt(tied.length)] ?? tied[0]!).action;
}

export function chooseEasyAction(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
): Action {
  const hu = legalActions.find(isImmediateWin);
  if (hu) return hu;
  if (legalActions.some((action) => action.type === 'claim')) {
    return chooseClaim(legalActions, rng);
  }

  const gangs = legalActions.filter((action) => action.type === 'selfGang');
  if (gangs.length > 0 && rng.nextInt(100) < RANDOM_GANG_RATE) {
    return gangs[rng.nextInt(gangs.length)]!;
  }

  const discards = uniqueDiscardActions(legalActions);
  if (discards.length === 0) {
    return fallbackAction(legalActions);
  }
  if (rng.nextInt(100) < SHANTEN_DISCARD_RATE) {
    return chooseShantenDiscard(view, legalActions, rng);
  }
  return discards[rng.nextInt(discards.length)]!;
}
