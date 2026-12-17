import {
  calculateShanten,
  type Action,
  type Claim,
  type PlayerView,
  type Tile,
} from '@mahjong/core';
import {
  isImmediateWin,
  uniqueDiscardActions,
  type ClaimAction,
  type SelfGangAction,
} from './actions';
import {
  buildRemainingCounts,
  calculateUkeire,
  evaluateBestDiscardFrom,
  evaluateDiscardCandidates,
  getOwnMeldCount,
  getOwnTiles,
  removeTiles,
  type ScoredDiscard,
} from './evaluate';
import { fallbackAction } from './fallback';
import type { BotRng } from './types';

function selectBestDiscard(candidates: readonly ScoredDiscard[], rng: BotRng): ScoredDiscard {
  const minShanten = Math.min(...candidates.map((item) => item.shanten));
  const byShanten = candidates.filter((item) => item.shanten === minShanten);
  const maxUkeire = Math.max(...byShanten.map((item) => item.ukeire));
  const byUkeire = byShanten.filter((item) => item.ukeire === maxUkeire);
  const maxSafety = Math.max(...byUkeire.map((item) => item.safety));
  const tied = byUkeire.filter((item) => item.safety === maxSafety);
  return tied[rng.nextInt(tied.length)] ?? tied[0]!;
}

function selectGang(
  view: PlayerView,
  legalActions: readonly Action[],
  bestDiscard: ScoredDiscard,
  rng: BotRng,
): SelfGangAction | null {
  const ownTiles = getOwnTiles(view);
  const meldCount = getOwnMeldCount(view);
  const remaining = buildRemainingCounts(view);
  const qualified: { action: SelfGangAction; shanten: number; ukeire: number }[] = [];

  for (const action of legalActions) {
    if (action.type !== 'selfGang') continue;
    let newShanten: number;
    let newUkeire: number;

    if (action.gangKind === 'concealed') {
      const afterGang = removeTiles(ownTiles, [action.tile, action.tile, action.tile, action.tile]);
      const newMeldCount = meldCount + 1;
      if (afterGang.length !== 13 - 3 * newMeldCount) continue;
      newShanten = calculateShanten(afterGang, newMeldCount);
      newUkeire = calculateUkeire(afterGang, newMeldCount, newShanten, remaining);
    } else {
      const afterGang = removeTiles(ownTiles, [action.tile]);
      if (afterGang.length !== 13 - 3 * meldCount) continue;
      newShanten = calculateShanten(afterGang, meldCount);
      newUkeire = calculateUkeire(afterGang, meldCount, newShanten, remaining);
    }

    const notWorse =
      newShanten < bestDiscard.shanten ||
      (newShanten === bestDiscard.shanten && newUkeire >= bestDiscard.ukeire);
    if (notWorse) {
      qualified.push({ action, shanten: newShanten, ukeire: newUkeire });
    }
  }

  if (qualified.length === 0) return null;
  const bestShanten = Math.min(...qualified.map((item) => item.shanten));
  const byShanten = qualified.filter((item) => item.shanten === bestShanten);
  const bestUkeire = Math.max(...byShanten.map((item) => item.ukeire));
  const tied = byShanten.filter((item) => item.ukeire === bestUkeire);
  return (tied[rng.nextInt(tied.length)] ?? tied[0]!).action;
}

function claimPriority(claim: Claim): number {
  switch (claim.kind) {
    case 'gang':
      return 3;
    case 'peng':
      return 2;
    case 'chi':
      return 1;
    default:
      return 0;
  }
}

function pendingDiscardTile(view: PlayerView): Tile | null {
  const last = view.discards[view.discards.length - 1];
  return last ? last.tile : null;
}

function chooseClaim(view: PlayerView, legalActions: readonly Action[], rng: BotRng): Action {
  const hu = legalActions.find(isImmediateWin);
  if (hu) return hu;

  const passAction =
    legalActions.find((action) => action.type === 'claim' && action.claim.kind === 'pass') ?? null;
  const nonPass = legalActions.filter(
    (action): action is ClaimAction => action.type === 'claim' && action.claim.kind !== 'pass',
  );
  if (nonPass.length === 0) {
    return passAction ?? fallbackAction(legalActions);
  }

  const remaining = buildRemainingCounts(view);
  const meldCount = getOwnMeldCount(view);
  const hand = [...view.hand];
  const pendingTile = pendingDiscardTile(view);
  if (pendingTile === null) {
    return passAction ?? fallbackAction(legalActions);
  }
  const passShanten = calculateShanten(hand, meldCount);
  const passUkeire = calculateUkeire(hand, meldCount, passShanten, remaining);
  const candidates: {
    action: ClaimAction;
    shanten: number;
    ukeire: number;
    priority: number;
  }[] = [];

  for (const action of nonPass) {
    const claim = action.claim;
    let shanten: number;
    let ukeire: number;
    let accepted: boolean;

    if (claim.kind === 'chi') {
      const afterClaim = removeTiles(hand, claim.tiles);
      if (afterClaim.length !== 14 - 3 * (meldCount + 1)) continue;
      const score = evaluateBestDiscardFrom(afterClaim, meldCount + 1, remaining);
      shanten = score.shanten;
      ukeire = score.ukeire;
      accepted = shanten < passShanten || (shanten === passShanten && ukeire > passUkeire);
    } else if (claim.kind === 'peng') {
      const afterClaim = removeTiles(hand, [pendingTile, pendingTile]);
      if (afterClaim.length !== 14 - 3 * (meldCount + 1)) continue;
      const score = evaluateBestDiscardFrom(afterClaim, meldCount + 1, remaining);
      shanten = score.shanten;
      ukeire = score.ukeire;
      accepted = shanten < passShanten || (shanten === passShanten && ukeire > passUkeire);
    } else if (claim.kind === 'gang') {
      if (view.wallRemaining <= 0) continue;
      const afterClaim = removeTiles(hand, [pendingTile, pendingTile, pendingTile]);
      if (afterClaim.length !== 13 - 3 * (meldCount + 1)) continue;
      shanten = calculateShanten(afterClaim, meldCount + 1);
      ukeire = calculateUkeire(afterClaim, meldCount + 1, shanten, remaining);
      accepted = shanten < passShanten || (shanten === passShanten && ukeire >= passUkeire);
    } else {
      continue;
    }

    if (accepted) {
      candidates.push({ action, shanten, ukeire, priority: claimPriority(claim) });
    }
  }

  if (candidates.length === 0) {
    return passAction ?? fallbackAction(legalActions);
  }
  const bestShanten = Math.min(...candidates.map((item) => item.shanten));
  const byShanten = candidates.filter((item) => item.shanten === bestShanten);
  const bestUkeire = Math.max(...byShanten.map((item) => item.ukeire));
  const byUkeire = byShanten.filter((item) => item.ukeire === bestUkeire);
  const bestPriority = Math.max(...byUkeire.map((item) => item.priority));
  const tied = byUkeire.filter((item) => item.priority === bestPriority);
  return (tied[rng.nextInt(tied.length)] ?? tied[0]!).action;
}

export function chooseNormalAction(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
): Action {
  if (legalActions.some((action) => action.type === 'claim')) {
    return chooseClaim(view, legalActions, rng);
  }

  const discardActions = uniqueDiscardActions(legalActions);
  const scored = evaluateDiscardCandidates(view, legalActions);
  if (discardActions.length === 0 || scored.length === 0) {
    return fallbackAction(legalActions);
  }
  const bestDiscard: ScoredDiscard = selectBestDiscard(scored, rng);
  const bestGang = selectGang(view, legalActions, bestDiscard, rng);
  return bestGang ?? bestDiscard.action;
}
