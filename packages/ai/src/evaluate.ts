import {
  calculateShanten,
  calculateShantenForHand,
  TILE_COUNT,
  TILE_KINDS,
  tileToIndex,
  type Action,
  type PlayerView,
  type Tile,
} from '@mahjong/core';
import type { DiscardAction } from './actions';

export interface HandScore {
  shanten: number;
  ukeire: number;
}

export interface ScoredDiscard {
  action: DiscardAction;
  shanten: number;
  ukeire: number;
  safety: number;
}

/** 自己当前可见的全部手牌（手牌 + 摸牌，不含副露）。 */
export function getOwnTiles(view: PlayerView): Tile[] {
  return view.drawnTile === null ? [...view.hand] : [...view.hand, view.drawnTile];
}

export function getOwnMeldCount(view: PlayerView): number {
  return view.melds[view.seat].length;
}

export function removeOneTile(tiles: readonly Tile[], tile: Tile): Tile[] {
  const index = tiles.indexOf(tile);
  if (index === -1) {
    throw new Error(`手牌中不存在 ${tile}`);
  }
  return [...tiles.slice(0, index), ...tiles.slice(index + 1)];
}

export function removeTiles(tiles: readonly Tile[], required: readonly Tile[]): Tile[] {
  let remaining = [...tiles];
  for (const tile of required) {
    remaining = removeOneTile(remaining, tile);
  }
  return remaining;
}

/**
 * 构建 34 种牌各自仍可能被摸到的数量：扣除自己手牌/摸牌、四家可见副露与全部弃牌。
 * 他人暗杠在个人视图中 tiles 为 null，不计入；自己暗杠对本人可见，按 4 张计入。
 */
export function buildRemainingCounts(view: PlayerView): number[] {
  const used = new Array<number>(TILE_COUNT).fill(0);
  const consume = (tile: Tile): void => {
    const index = tileToIndex(tile);
    used[index] = (used[index] ?? 0) + 1;
  };

  for (const tile of view.hand) consume(tile);
  if (view.drawnTile !== null) consume(view.drawnTile);
  for (const seatMelds of view.melds) {
    for (const meld of seatMelds) {
      if (meld.tiles === null) continue;
      for (const tile of meld.tiles) consume(tile);
    }
  }
  for (const discard of view.discards) consume(discard.tile);

  return used.map((count) => Math.max(0, 4 - count));
}

/** 统计 34 种牌中能降低当前向听数（或直接和牌）的剩余枚数。 */
export function calculateUkeire(
  hand: readonly Tile[],
  meldCount: number,
  shanten: number,
  remaining: readonly number[],
): number {
  let total = 0;
  for (let index = 0; index < TILE_COUNT; index += 1) {
    const count = remaining[index] ?? 0;
    if (count <= 0) continue;
    const afterDraw = [...hand, TILE_KINDS[index]!];
    if (calculateShantenForHand(afterDraw, meldCount) < shanten) {
      total += count;
    }
  }
  return total;
}

/**
 * 对 14 - 3 * meldCount 张牌形枚举打出一张后的最优结果：
 * 先最小化向听数，再在最小向听候选中最大化有效进张。
 */
export function evaluateBestDiscardFrom(
  hand: readonly Tile[],
  meldCount: number,
  remaining: readonly number[],
): HandScore {
  const options: { afterDiscard: Tile[]; shanten: number }[] = [];
  let bestShanten = Number.POSITIVE_INFINITY;

  for (const tile of new Set(hand)) {
    const afterDiscard = removeOneTile(hand, tile);
    if (afterDiscard.length !== 13 - 3 * meldCount) continue;
    const shanten = calculateShanten(afterDiscard, meldCount);
    options.push({ afterDiscard, shanten });
    if (shanten < bestShanten) bestShanten = shanten;
  }
  if (options.length === 0) {
    throw new Error('无法评估当前手牌：没有可打出的牌');
  }

  let bestUkeire = -1;
  for (const option of options) {
    if (option.shanten !== bestShanten) continue;
    const ukeire = calculateUkeire(option.afterDiscard, meldCount, option.shanten, remaining);
    if (ukeire > bestUkeire) bestUkeire = ukeire;
  }
  return { shanten: bestShanten, ukeire: bestUkeire };
}

/**
 * 简单防守评分：字牌/幺九、对手已打出的牌、已见张数越多越安全。
 * 仅使用自己的手牌与公开信息（他人暗杠牌种不可见，按 null 忽略）。
 */
export function calculateSafety(view: PlayerView, tile: Tile): number {
  const index = tileToIndex(tile);
  const isHonor = index >= 27;
  const isTerminal = !isHonor && (index % 9 === 0 || index % 9 === 8);
  let score = isHonor ? 3 : isTerminal ? 2 : 0;

  if (view.discards.some((discard) => discard.seat !== view.seat && discard.tile === tile)) {
    score += 4;
  }

  let visible = 0;
  for (const discard of view.discards) {
    if (discard.tile === tile) visible += 1;
  }
  for (const seatMelds of view.melds) {
    for (const meld of seatMelds) {
      if (meld.tiles === null) continue;
      for (const meldTile of meld.tiles) {
        if (meldTile === tile) visible += 1;
      }
    }
  }
  for (const handTile of view.hand) {
    if (handTile === tile) visible += 1;
  }
  if (view.drawnTile === tile) visible += 1;

  return score + Math.min(visible, 4);
}

/** 评估所有不同的合法出牌候选；仅对最小向听候选计算有效进张。 */
export function evaluateDiscardCandidates(
  view: PlayerView,
  legalActions: readonly Action[],
): ScoredDiscard[] {
  const remaining = buildRemainingCounts(view);
  const ownTiles = getOwnTiles(view);
  const meldCount = getOwnMeldCount(view);
  const seen = new Set<Tile>();
  const evaluated: { action: DiscardAction; afterDiscard: Tile[]; shanten: number }[] = [];

  for (const action of legalActions) {
    if (action.type !== 'discard' || seen.has(action.tile)) continue;
    seen.add(action.tile);
    const afterDiscard = removeOneTile(ownTiles, action.tile);
    if (afterDiscard.length !== 13 - 3 * meldCount) {
      throw new Error('手牌张数与副露数不一致');
    }
    evaluated.push({
      action,
      afterDiscard,
      shanten: calculateShanten(afterDiscard, meldCount),
    });
  }

  if (evaluated.length === 0) return [];
  const minShanten = Math.min(...evaluated.map((item) => item.shanten));
  return evaluated.map((item) => ({
    action: item.action,
    shanten: item.shanten,
    ukeire:
      item.shanten === minShanten
        ? calculateUkeire(item.afterDiscard, meldCount, item.shanten, remaining)
        : 0,
    safety: calculateSafety(view, item.action.tile),
  }));
}
