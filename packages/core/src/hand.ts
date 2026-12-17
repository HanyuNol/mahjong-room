import type { Meld } from './types';
import { countTiles, isSuitedIndex, tileToIndex, TILE_COUNT, TILE_KINDS, type Tile } from './tiles';

export interface WinPatterns {
  standard: boolean;
  sevenPairs: { hasQuad: boolean } | null;
  thirteenOrphans: boolean;
  allNotConnected: { sevenStar: boolean } | null;
  combinationDragon: boolean;
  any: boolean;
}

const ORPHAN_INDICES = new Set([0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33]);

function emptyPatterns(): WinPatterns {
  return {
    standard: false,
    sevenPairs: null,
    thirteenOrphans: false,
    allNotConnected: null,
    combinationDragon: false,
    any: false,
  };
}

const KNITTED_GROUP_RANKS: readonly (readonly number[])[] = [
  [0, 3, 6], // 1、4、7
  [1, 4, 7], // 2、5、8
  [2, 5, 8], // 3、6、9
];

const SUIT_PERMUTATIONS: readonly (readonly number[])[] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/**
 * 组合龙：三色 147/258/369 九张序数牌（花色与三组一一对应，共 6 种排列）作三副特殊顺子，
 * 加一副普通面子（或已有 1 副副露）与一对将。
 */
function isCombinationDragon(counts: number[], meldCount: number): boolean {
  if (meldCount > 1) {
    return false;
  }
  for (const permutation of SUIT_PERMUTATIONS) {
    const remaining = [...counts];
    let valid = true;
    for (let suit = 0; suit < 3; suit += 1) {
      const ranks = KNITTED_GROUP_RANKS[permutation[suit]!]!;
      for (const rankIndex of ranks) {
        const tileIndex = suit * 9 + rankIndex;
        if ((remaining[tileIndex] ?? 0) < 1) {
          valid = false;
          break;
        }
        remaining[tileIndex]! -= 1;
      }
      if (!valid) break;
    }
    if (!valid) continue;

    if (meldCount === 1) {
      const pairIndex = remaining.findIndex((count) => count > 0);
      if (
        pairIndex !== -1 &&
        remaining[pairIndex] === 2 &&
        remaining.every((count, index) => index === pairIndex || count === 0)
      ) {
        return true;
      }
      continue;
    }

    for (let pairIndex = 0; pairIndex < TILE_COUNT; pairIndex += 1) {
      if ((remaining[pairIndex] ?? 0) < 2) continue;
      const candidate = [...remaining];
      candidate[pairIndex]! -= 2;
      if (canFormStandardSets(candidate, 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 全不靠/七星不靠：14 张互不相同，数牌按三种花色分别落在 147/258/369 三组且不重复，其余为字牌。
 * 七种字牌全部出现时为七星不靠。
 */
function getAllNotConnected(counts: number[], meldCount: number): { sevenStar: boolean } | null {
  if (meldCount !== 0) {
    return null;
  }
  if (counts.some((count) => count > 1)) {
    return null;
  }

  const usedGroups = new Set<number>();
  for (let suit = 0; suit < 3; suit += 1) {
    const groups = new Set<number>();
    for (let rankIndex = 0; rankIndex < 9; rankIndex += 1) {
      if (counts[suit * 9 + rankIndex] === 1) {
        groups.add(rankIndex % 3);
      }
    }
    if (groups.size > 1) {
      return null;
    }
    if (groups.size === 1) {
      const group = [...groups][0]!;
      if (usedGroups.has(group)) {
        return null;
      }
      usedGroups.add(group);
    }
  }

  let honorCount = 0;
  for (let index = 27; index < TILE_COUNT; index += 1) {
    if (counts[index] === 1) {
      honorCount += 1;
    }
  }
  if (honorCount < 5 || honorCount > 7) {
    return null;
  }
  return { sevenStar: honorCount === 7 };
}

function canFormStandardSets(counts: number[], setsNeeded: number): boolean {
  if (setsNeeded === 0) {
    return counts.every((count) => count === 0);
  }

  const first = counts.findIndex((count) => count > 0);
  if (first === -1) {
    return false;
  }

  if (counts[first]! >= 3) {
    counts[first]! -= 3;
    const ok = canFormStandardSets(counts, setsNeeded - 1);
    counts[first]! += 3;
    if (ok) {
      return true;
    }
  }

  if (isSuitedIndex(first) && first % 9 <= 6 && counts[first + 1]! > 0 && counts[first + 2]! > 0) {
    counts[first]! -= 1;
    counts[first + 1]! -= 1;
    counts[first + 2]! -= 1;
    const ok = canFormStandardSets(counts, setsNeeded - 1);
    counts[first]! += 1;
    counts[first + 1]! += 1;
    counts[first + 2]! += 1;
    if (ok) {
      return true;
    }
  }

  return false;
}

function isStandardWin(counts: number[], setsNeeded: number): boolean {
  for (let pairIndex = 0; pairIndex < TILE_COUNT; pairIndex += 1) {
    if (counts[pairIndex]! < 2) {
      continue;
    }
    const candidate = [...counts];
    candidate[pairIndex]! -= 2;
    if (canFormStandardSets(candidate, setsNeeded)) {
      return true;
    }
  }
  return false;
}

/**
 * 判定手牌（已包含和牌张）命中的和牌结构。
 * 只负责牌型结构，不计算番种、番数或起胡门槛。
 */
export function getWinPatterns(concealed: readonly Tile[], melds: readonly Meld[]): WinPatterns {
  if (melds.length > 4 || concealed.length !== 14 - 3 * melds.length) {
    return emptyPatterns();
  }

  const counts = countTiles(concealed);
  if (counts.some((count) => count > 4)) {
    return emptyPatterns();
  }

  const standard = isStandardWin(counts, 4 - melds.length);

  let sevenPairs: WinPatterns['sevenPairs'] = null;
  if (melds.length === 0 && concealed.length === 14 && counts.every((count) => count % 2 === 0)) {
    sevenPairs = { hasQuad: counts.some((count) => count === 4) };
  }

  let thirteenOrphans = false;
  if (melds.length === 0 && concealed.length === 14) {
    let orphanTotal = 0;
    let allOrphansPresent = true;
    for (const index of ORPHAN_INDICES) {
      if (counts[index]! < 1) {
        allOrphansPresent = false;
        break;
      }
      orphanTotal += counts[index]!;
    }
    thirteenOrphans = allOrphansPresent && orphanTotal === 14;
  }

  const allNotConnected =
    melds.length === 0 && concealed.length === 14 ? getAllNotConnected(counts, melds.length) : null;
  const combinationDragon = isCombinationDragon(counts, melds.length);

  return {
    standard,
    sevenPairs,
    thirteenOrphans,
    allNotConnected,
    combinationDragon,
    any:
      standard ||
      sevenPairs !== null ||
      thirteenOrphans ||
      allNotConnected !== null ||
      combinationDragon,
  };
}

function calculateStandardShanten(counts: number[], meldCount: number): number {
  const setSlots = 4 - meldCount;
  const memo = new Map<string, number>();

  function search(current: number[], sets: number, taatsu: number, pairUsed: boolean): number {
    const key = `${current.join('')}|${sets}|${taatsu}|${pairUsed ? 1 : 0}`;
    const cached = memo.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const first = current.findIndex((count) => count > 0);
    let best: number;
    if (first === -1) {
      best = 2 * sets + taatsu + (pairUsed ? 1 : 0);
    } else {
      // 先尝试把第一张牌当作孤立牌跳过，再枚举所有可能的面子/搭子组合。
      current[first]! -= 1;
      best = search(current, sets, taatsu, pairUsed);
      current[first]! += 1;

      const hasSetSlot = sets + taatsu < setSlots;
      if (hasSetSlot) {
        if (current[first]! >= 3) {
          current[first]! -= 3;
          const value = search(current, sets + 1, taatsu, pairUsed);
          if (value > best) best = value;
          current[first]! += 3;
        }

        if (
          isSuitedIndex(first) &&
          first % 9 <= 6 &&
          current[first + 1]! > 0 &&
          current[first + 2]! > 0
        ) {
          current[first]! -= 1;
          current[first + 1]! -= 1;
          current[first + 2]! -= 1;
          const value = search(current, sets + 1, taatsu, pairUsed);
          if (value > best) best = value;
          current[first]! += 1;
          current[first + 1]! += 1;
          current[first + 2]! += 1;
        }

        if (current[first]! >= 2) {
          current[first]! -= 2;
          const value = search(current, sets, taatsu + 1, pairUsed);
          if (value > best) best = value;
          current[first]! += 2;
        }

        if (isSuitedIndex(first) && first % 9 <= 7 && current[first + 1]! > 0) {
          current[first]! -= 1;
          current[first + 1]! -= 1;
          const value = search(current, sets, taatsu + 1, pairUsed);
          if (value > best) best = value;
          current[first]! += 1;
          current[first + 1]! += 1;
        }

        if (isSuitedIndex(first) && first % 9 <= 6 && current[first + 2]! > 0) {
          current[first]! -= 1;
          current[first + 2]! -= 1;
          const value = search(current, sets, taatsu + 1, pairUsed);
          if (value > best) best = value;
          current[first]! += 1;
          current[first + 2]! += 1;
        }
      }

      if (!pairUsed && current[first]! >= 2) {
        current[first]! -= 2;
        const value = search(current, sets, taatsu, true);
        if (value > best) best = value;
        current[first]! += 2;
      }
    }

    memo.set(key, best);
    return best;
  }

  return 8 - 2 * meldCount - search(counts, 0, 0, false);
}

function calculateSevenPairsShanten(counts: number[]): number {
  const pairs = counts.reduce((sum, count) => sum + Math.floor(count / 2), 0);
  return 6 - pairs;
}

function calculateThirteenOrphansShanten(counts: number[]): number {
  let distinct = 0;
  let hasPair = false;
  for (const index of ORPHAN_INDICES) {
    if (counts[index]! >= 1) {
      distinct += 1;
      if (counts[index]! >= 2) {
        hasPair = true;
      }
    }
  }
  return 13 - distinct - (hasPair ? 1 : 0);
}

/**
 * 计算 13 - 3 * meldCount 或 14 - 3 * meldCount 张手牌的向听数。
 * 返回 -1 已和牌结构、0 听牌、1 一向听，依此类推；14 张形态用于评估摸牌后的牌姿。
 */
export function calculateShantenForHand(concealed: readonly Tile[], meldCount: number): number {
  if (!Number.isInteger(meldCount) || meldCount < 0 || meldCount > 4) {
    throw new RangeError(`副露数必须在 0..4 之间：${String(meldCount)}`);
  }
  const baseLength = 13 - 3 * meldCount;
  if (concealed.length !== baseLength && concealed.length !== baseLength + 1) {
    throw new RangeError(
      `向听数计算需要 ${baseLength} 或 ${baseLength + 1} 张牌，实际为 ${concealed.length} 张`,
    );
  }

  const counts = countTiles(concealed);
  let result = calculateStandardShanten(counts, meldCount);
  if (meldCount === 0) {
    result = Math.min(result, calculateSevenPairsShanten(counts));
    result = Math.min(result, calculateThirteenOrphansShanten(counts));
  }
  return result;
}

/**
 * 计算 13 - 3 * meldCount 张手牌的向听数。
 * 返回 -1 已和牌结构、0 听牌、1 一向听，依此类推。
 */
export function calculateShanten(concealed: readonly Tile[], meldCount: number): number {
  if (!Number.isInteger(meldCount) || meldCount < 0 || meldCount > 4) {
    throw new RangeError(`副露数必须在 0..4 之间：${String(meldCount)}`);
  }
  if (concealed.length !== 13 - 3 * meldCount) {
    throw new RangeError(
      `向听数计算需要 ${13 - 3 * meldCount} 张牌，实际为 ${concealed.length} 张`,
    );
  }
  return calculateShantenForHand(concealed, meldCount);
}

/**
 * 列出使 13 - 3 * meldCount 张手牌和牌的牌种（不计起胡番数）。
 * 已在自己手牌与副露中用满 4 张的牌种会被排除；非听牌形态返回空数组。
 */
export function findWinningTiles(concealed: readonly Tile[], melds: readonly Meld[]): Tile[] {
  if (melds.length > 4 || concealed.length !== 13 - 3 * melds.length) {
    return [];
  }

  const ownCounts = countTiles(concealed);
  const usedCounts = [...ownCounts];
  for (const meld of melds) {
    for (const tile of meld.tiles) {
      usedCounts[tileToIndex(tile)]! += 1;
    }
  }

  const waits: Tile[] = [];
  for (let index = 0; index < TILE_COUNT; index += 1) {
    if (usedCounts[index]! >= 4) {
      continue;
    }
    const candidate = [...concealed, TILE_KINDS[index]!];
    if (getWinPatterns(candidate, melds).any) {
      waits.push(TILE_KINDS[index]!);
    }
  }
  return waits;
}
