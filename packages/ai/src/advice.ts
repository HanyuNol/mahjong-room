import {
  MCR_FAN_TABLE,
  calculateShanten,
  calculateShantenForHand,
  evaluateWin,
  findWinningTiles,
  getWinPatterns,
  tileToIndex,
  type FanItem,
  type Meld,
  type MeldView,
  type PlayerView,
  type RuleConfig,
  type Tile,
  type WinEvaluation,
} from '@mahjong/core';
import {
  buildRemainingCounts,
  calculateUkeire,
  getOwnMeldCount,
  getOwnTiles,
  removeOneTile,
} from './evaluate';

export interface AdviceWaitTile {
  tile: Tile;
  /** 自己可见信息下仍可能出现的张数（不含对手手牌/牌墙具体内容）。 */
  remaining: number;
  /** 按点和口径保守估算的总番（不含自摸 1 番）。 */
  fan: number;
  meetsMinFan: boolean;
  fanItems: FanItem[];
}

export interface DiscardAdvice {
  tile: Tile;
  shanten: number;
  ukeire: number;
  waits: AdviceWaitTile[];
}

export interface FanTableCount {
  fan: number;
  count: number;
}

export interface HandAdvice {
  canWinNow: boolean;
  winNowType: 'self_draw' | 'discard' | null;
  winNowFan: number | null;
  winNowFanItems: FanItem[];
  /** 当前最优状态：可出牌时按最佳出牌后的向听；13 张形态按当前手牌。 */
  currentShanten: number;
  tenpai: boolean;
  ukeire: number;
  waits: AdviceWaitTile[];
  recommendedDiscard: DiscardAdvice | null;
  discardOptions: DiscardAdvice[];
  flowerCount: number;
  flowerFan: number;
  minFan: number;
  fanTableCounts: FanTableCount[];
  fanTableTotal: number;
}

const FLOWER_FAN = MCR_FAN_TABLE.find((item) => item.name === '花牌')?.fan ?? 1;

function collectVisibleTiles(view: PlayerView): Tile[] {
  const visible: Tile[] = [];
  for (const discard of view.discards) {
    visible.push(discard.tile);
  }
  for (const seatMelds of view.melds) {
    for (const meld of seatMelds) {
      if (meld.kind === 'gang' && meld.gangKind === 'concealed') continue;
      if (meld.tiles !== null) visible.push(...meld.tiles);
    }
  }
  return visible;
}

function toScoringMelds(melds: readonly MeldView[]): Meld[] {
  const result: Meld[] = [];
  for (const meld of melds) {
    if (meld.tiles === null) continue;
    if (meld.kind === 'chi') {
      const tiles = meld.tiles;
      if (tiles.length !== 3) continue;
      result.push({
        kind: 'chi',
        tiles: [tiles[0]!, tiles[1]!, tiles[2]!],
        claimedTile: meld.claimedTile,
        fromSeat: meld.fromSeat,
      });
    } else if (meld.kind === 'peng') {
      const tiles = meld.tiles;
      if (tiles.length !== 3) continue;
      result.push({
        kind: 'peng',
        tiles: [tiles[0]!, tiles[1]!, tiles[2]!],
        fromSeat: meld.fromSeat,
      });
    } else {
      const tiles = meld.tiles;
      if (tiles.length !== 4) continue;
      result.push({
        kind: 'gang',
        gangKind: meld.gangKind,
        tiles: [tiles[0]!, tiles[1]!, tiles[2]!, tiles[3]!],
        fromSeat: meld.fromSeat,
      });
    }
  }
  return result;
}

function removeOneVisible(tiles: readonly Tile[], tile: Tile): Tile[] {
  const index = tiles.indexOf(tile);
  if (index === -1) return [...tiles];
  return [...tiles.slice(0, index), ...tiles.slice(index + 1)];
}

function evaluateWaitTiles(
  view: PlayerView,
  melds: readonly Meld[],
  hand13: readonly Tile[],
  remaining: readonly number[],
  minFan: number,
  options: { winType: 'discard' | 'self_draw'; excludeVisibleTile?: Tile | null },
): AdviceWaitTile[] {
  const baseVisible = collectVisibleTiles(view);
  const visibleTiles =
    options.excludeVisibleTile === null || options.excludeVisibleTile === undefined
      ? baseVisible
      : removeOneVisible(baseVisible, options.excludeVisibleTile);
  const waits = findWinningTiles(hand13, melds);
  const result: AdviceWaitTile[] = [];
  for (const tile of waits) {
    const evaluation = evaluateWin({
      concealed: [...hand13, tile],
      melds,
      winningTile: tile,
      winType: options.winType,
      fromSeat: null,
      roundWind: view.roundWind,
      seatWind: view.seatWind,
      selfDrawAfterKong: false,
      isLastTileWin: false,
      visibleTiles,
      flowers: view.flowers[view.seat],
      minFan,
    });
    result.push({
      tile,
      remaining: remaining[tileToIndex(tile)] ?? 0,
      fan: evaluation.totalFan,
      meetsMinFan: evaluation.meetsMinFan,
      fanItems: evaluation.fanItems,
    });
  }
  result.sort((a, b) => {
    const meetDiff = Number(b.meetsMinFan) - Number(a.meetsMinFan);
    if (meetDiff !== 0) return meetDiff;
    if (b.fan !== a.fan) return b.fan - a.fan;
    if (b.remaining !== a.remaining) return b.remaining - a.remaining;
    return a.tile.localeCompare(b.tile);
  });
  return result;
}

function fanTableCounts(): FanTableCount[] {
  const counts = new Map<number, number>();
  for (const item of MCR_FAN_TABLE) {
    counts.set(item.fan, (counts.get(item.fan) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([fan, count]) => ({ fan, count }))
    .sort((a, b) => b.fan - a.fan);
}

function waitPotential(waits: readonly AdviceWaitTile[]): number {
  let total = 0;
  for (const wait of waits) {
    if (!wait.meetsMinFan) continue;
    total += wait.remaining * (8 + wait.fan);
  }
  return total;
}

/**
 * 只基于本人 PlayerView 与公开规则计算手牌助手信息：可胡提示、向听/听牌、
 * 听牌张剩余与预计番数、推荐出牌、花牌计数与番型表统计。绝不读取隐藏信息。
 */
export function analyzeHandAdvice(view: PlayerView, ruleConfig: RuleConfig): HandAdvice {
  const ownMelds = toScoringMelds(view.melds[view.seat]);
  const meldCount = getOwnMeldCount(view);
  const ownTiles = getOwnTiles(view);
  const remaining = buildRemainingCounts(view);
  const minFan = ruleConfig.minFan;
  const visibleTiles = collectVisibleTiles(view);
  const flowerCount = view.flowers[view.seat].length;
  const flowerFan = flowerCount * FLOWER_FAN;

  let canWinNow = false;
  let winNowType: HandAdvice['winNowType'] = null;
  let winNowFan: number | null = null;
  let winNowFanItems: FanItem[] = [];

  const selfHuAction = view.legalActions.find((action) => action.type === 'selfHu');
  const claimHuAction = view.legalActions.find(
    (action) => action.type === 'claim' && action.claim.kind === 'hu',
  );
  if (selfHuAction !== undefined && view.drawnTile !== null) {
    canWinNow = true;
    winNowType = 'self_draw';
    const evaluation: WinEvaluation = evaluateWin({
      concealed: ownTiles,
      melds: ownMelds,
      winningTile: view.drawnTile,
      winType: 'self_draw',
      fromSeat: null,
      roundWind: view.roundWind,
      seatWind: view.seatWind,
      selfDrawAfterKong: false,
      isLastTileWin: view.wallRemaining === 0,
      visibleTiles,
      flowers: view.flowers[view.seat],
      minFan,
    });
    winNowFan = evaluation.totalFan;
    winNowFanItems = evaluation.fanItems;
  } else if (claimHuAction !== undefined) {
    const lastDiscard = view.discards[view.discards.length - 1] ?? null;
    canWinNow = true;
    winNowType = 'discard';
    if (lastDiscard !== null) {
      const evaluation = evaluateWin({
        concealed: [...ownTiles, lastDiscard.tile],
        melds: ownMelds,
        winningTile: lastDiscard.tile,
        winType: 'discard',
        fromSeat: lastDiscard.seat,
        roundWind: view.roundWind,
        seatWind: view.seatWind,
        selfDrawAfterKong: false,
        isLastTileWin: false,
        visibleTiles: removeOneVisible(visibleTiles, lastDiscard.tile),
        flowers: view.flowers[view.seat],
        minFan,
      });
      winNowFan = evaluation.totalFan;
      winNowFanItems = evaluation.fanItems;
    }
  }

  const hand13Shape = 13 - 3 * meldCount;
  const fullShape = 14 - 3 * meldCount;
  const discardOptions: DiscardAdvice[] = [];
  let waits: AdviceWaitTile[] = [];
  let currentShanten = 0;
  let ukeire = 0;

  if (ownTiles.length === fullShape) {
    const legalDiscardTiles = view.legalActions
      .filter(
        (action): action is Extract<typeof action, { type: 'discard' }> =>
          action.type === 'discard',
      )
      .map((action) => action.tile);
    const candidateTiles =
      legalDiscardTiles.length > 0 ? [...new Set(legalDiscardTiles)] : [...new Set(ownTiles)];
    for (const tile of candidateTiles) {
      const afterDiscard = removeOneTile(ownTiles, tile);
      if (afterDiscard.length !== hand13Shape) continue;
      const shanten = calculateShanten(afterDiscard, meldCount);
      const ukeireValue = calculateUkeire(afterDiscard, meldCount, shanten, remaining);
      const waitTiles =
        shanten === 0
          ? evaluateWaitTiles(view, ownMelds, afterDiscard, remaining, minFan, {
              winType: 'discard',
            })
          : [];
      discardOptions.push({
        tile,
        shanten,
        ukeire: ukeireValue,
        waits: waitTiles,
      });
    }
    discardOptions.sort((a, b) => {
      if (a.shanten !== b.shanten) return a.shanten - b.shanten;
      if (b.ukeire !== a.ukeire) return b.ukeire - a.ukeire;
      const potentialDiff = waitPotential(b.waits) - waitPotential(a.waits);
      if (potentialDiff !== 0) return potentialDiff;
      return a.tile.localeCompare(b.tile);
    });
    const best = discardOptions[0] ?? null;
    currentShanten = best?.shanten ?? calculateShantenForHand(ownTiles, meldCount);
    ukeire = best?.ukeire ?? 0;
    waits = best?.waits ?? [];
  } else if (ownTiles.length === hand13Shape) {
    currentShanten = calculateShanten(ownTiles, meldCount);
    ukeire = calculateUkeire(ownTiles, meldCount, currentShanten, remaining);
    waits =
      currentShanten === 0
        ? evaluateWaitTiles(view, ownMelds, ownTiles, remaining, minFan, {
            winType: 'discard',
          })
        : [];
  } else {
    // 不合法/极端形态：保守返回当前向听，不抛错，避免阻塞牌桌。
    const normalized = [...ownTiles];
    while (normalized.length > hand13Shape && normalized.length > 0) normalized.pop();
    currentShanten = calculateShantenForHand(normalized, meldCount);
    ukeire = 0;
    waits = [];
  }

  const recommendedDiscard = discardOptions[0] ?? null;
  const tenpai = canWinNow || waits.length > 0;
  const hasAnyWinningStructure =
    ownTiles.length === fullShape ? getWinPatterns(ownTiles, ownMelds).any : false;

  return {
    canWinNow,
    winNowType,
    winNowFan,
    winNowFanItems,
    currentShanten: hasAnyWinningStructure && canWinNow ? -1 : currentShanten,
    tenpai,
    ukeire,
    waits,
    recommendedDiscard,
    discardOptions,
    flowerCount,
    flowerFan,
    minFan,
    fanTableCounts: fanTableCounts(),
    fanTableTotal: MCR_FAN_TABLE.length,
  };
}
