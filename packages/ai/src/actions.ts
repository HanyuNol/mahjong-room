import type { Action, Claim, Tile } from '@mahjong/core';

export type DiscardAction = Extract<Action, { type: 'discard' }>;
export type SelfGangAction = Extract<Action, { type: 'selfGang' }>;
export type ClaimAction = Extract<Action, { type: 'claim' }>;

export function isImmediateWin(action: Action): boolean {
  return action.type === 'selfHu' || (action.type === 'claim' && action.claim.kind === 'hu');
}

function chiTilesEqual(first: readonly [Tile, Tile], second: readonly [Tile, Tile]): boolean {
  return (
    (first[0] === second[0] && first[1] === second[1]) ||
    (first[0] === second[1] && first[1] === second[0])
  );
}

function claimsEqual(first: Claim, second: Claim): boolean {
  if (first.kind !== second.kind) return false;
  if (first.kind === 'chi' && second.kind === 'chi') {
    return chiTilesEqual(first.tiles, second.tiles);
  }
  return true;
}

/** 按动作语义比较（吃牌两张牌顺序无关）。 */
export function actionsEqual(first: Action, second: Action): boolean {
  if (first.type !== second.type) return false;
  switch (first.type) {
    case 'discard':
      return second.type === 'discard' && first.tile === second.tile;
    case 'selfHu':
      return true;
    case 'selfGang':
      return (
        second.type === 'selfGang' &&
        first.gangKind === second.gangKind &&
        first.tile === second.tile
      );
    case 'claim':
      return second.type === 'claim' && claimsEqual(first.claim, second.claim);
  }
}

/** 返回 legalActions 中与 candidate 语义相等的原始动作；不存在时返回 null。 */
export function findLegalAction(legalActions: readonly Action[], candidate: Action): Action | null {
  return legalActions.find((action) => actionsEqual(action, candidate)) ?? null;
}

export function uniqueDiscardActions(legalActions: readonly Action[]): DiscardAction[] {
  const seen = new Set<Tile>();
  const result: DiscardAction[] = [];
  for (const action of legalActions) {
    if (action.type !== 'discard' || seen.has(action.tile)) continue;
    seen.add(action.tile);
    result.push(action);
  }
  return result;
}
