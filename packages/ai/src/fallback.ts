import type { Action } from '@mahjong/core';

/** 兜底顺序：pass → 第一张 discard → legalActions[0]；空数组抛出 RangeError。 */
export function fallbackAction(legalActions: readonly Action[]): Action {
  if (legalActions.length === 0) {
    throw new RangeError('没有合法动作可供兜底选择');
  }
  const pass = legalActions.find(
    (action) => action.type === 'claim' && action.claim.kind === 'pass',
  );
  if (pass) return pass;
  const discard = legalActions.find((action) => action.type === 'discard');
  if (discard) return discard;
  return legalActions[0]!;
}
