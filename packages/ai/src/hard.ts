import {
  DEFAULT_RULE_CONFIG,
  TILE_KINDS,
  calculateShanten,
  calculateShantenForHand,
  evaluateWin,
  findWinningTiles,
  tileToIndex,
  type Action,
  type Claim,
  type Meld,
  type MeldView,
  type PlayerView,
  type SeatIndex,
  type Tile,
  type WinEvaluation,
  type WinEvaluationInput,
} from '@mahjong/core';
import {
  isImmediateWin,
  uniqueDiscardActions,
  type ClaimAction,
  type DiscardAction,
  type SelfGangAction,
} from './actions';
import {
  calculateUkeire,
  evaluateDiscardCandidates,
  getOwnMeldCount,
  getOwnTiles,
  removeOneTile,
  removeTiles,
} from './evaluate';
import { fallbackAction } from './fallback';
import type { BotRng } from './types';

const OPEN_MELD_WEIGHT = 22;
const VISIBLE_DANGER_RELIEF = 0.9;
const MAX_SIMULATION_CANDIDATES = 4;
const CLAIM_ACCEPT_MARGIN = 15;
const GANG_ACCEPT_MARGIN = 6;

interface HardDiscardCandidate {
  action: DiscardAction;
  hand: Tile[];
  shanten: number;
  ukeire: number;
  tenpaiValue: number;
  potential: number;
  simulation: number;
  danger: number;
  score: number;
}

interface WinEvalCache {
  entries: Map<string, WinEvaluation>;
}

/** 从 `deadlineMs` 派生确定性模拟预算，不读取系统时钟。 */
export function hardSimulationSamples(deadlineMs: number): number {
  if (!Number.isFinite(deadlineMs) || deadlineMs <= 0) return 1;
  if (deadlineMs <= 350) return 2;
  if (deadlineMs <= 700) return 4;
  return 6;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function tileSuit(tile: Tile): 'm' | 'p' | 's' | 'z' {
  if (tile.startsWith('m')) return 'm';
  if (tile.startsWith('p')) return 'p';
  if (tile.startsWith('s')) return 's';
  return 'z';
}

function tileRank(tile: Tile): number {
  const rank = Number(tile[1]);
  return Number.isFinite(rank) ? rank : 0;
}

function isHonorTile(tile: Tile): boolean {
  return tile.startsWith('z');
}

function isTerminalTile(tile: Tile): boolean {
  if (isHonorTile(tile)) return false;
  const rank = tileRank(tile);
  return rank === 1 || rank === 9;
}

function ownMeldViews(view: PlayerView): MeldView[] {
  return view.melds[view.seat];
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

/** 计算指定手牌与副露之外仍可能摸到的 34 种牌数量（只用可见信息）。 */
function remainingCountsFor(
  view: PlayerView,
  concealed: readonly Tile[],
  extraMelds: readonly Meld[] = [],
): number[] {
  const used = new Array<number>(34).fill(0);
  const consume = (tile: Tile): void => {
    const index = tileToIndex(tile);
    used[index] = (used[index] ?? 0) + 1;
  };
  for (const tile of concealed) consume(tile);
  for (const seatMelds of view.melds) {
    for (const meld of seatMelds) {
      if (meld.tiles === null) continue;
      for (const tile of meld.tiles) consume(tile);
    }
  }
  for (const meld of extraMelds) {
    for (const tile of meld.tiles) consume(tile);
  }
  for (const discard of view.discards) consume(discard.tile);
  return used.map((count) => Math.max(0, 4 - count));
}

function meldsKey(melds: readonly Meld[]): string {
  return melds
    .map((meld) => {
      if (meld.kind === 'chi') return `c${meld.tiles.join('')}`;
      if (meld.kind === 'peng') return `p${meld.tiles.join('')}`;
      return `g${meld.gangKind}${meld.tiles.join('')}`;
    })
    .join('|');
}

function evaluateWinningCache(
  view: PlayerView,
  hand13: readonly Tile[],
  melds: readonly Meld[],
  winningTile: Tile,
  cache: WinEvalCache,
  minFan: number,
): WinEvaluation {
  const key = `${hand13.join(',')}#${meldsKey(melds)}#${winningTile}#${view.flowers[view.seat].join(',')}#${view.seatWind}#${minFan}`;
  const cached = cache.entries.get(key);
  if (cached !== undefined) return cached;
  const input: WinEvaluationInput = {
    concealed: [...hand13, winningTile],
    melds,
    winningTile,
    winType: 'self_draw',
    fromSeat: null,
    roundWind: view.roundWind,
    seatWind: view.seatWind,
    selfDrawAfterKong: false,
    isLastTileWin: false,
    visibleTiles: collectVisibleTiles(view),
    flowers: view.flowers[view.seat],
    minFan,
  };
  const evaluation = evaluateWin(input);
  cache.entries.set(key, evaluation);
  return evaluation;
}

function waitFanScore(evaluation: WinEvaluation): number {
  if (!evaluation.meetsMinFan) return 0;
  return 45 + Math.min(evaluation.totalFan, 60) * 1.5;
}

/**
 * 对 13 - 3 * meldCount 张听牌形态计算听牌张与番数价值。
 * 仅使用 PlayerView 中本人可见信息；未达当前起和门槛的听牌张不计有效价值。
 */
export function evaluateTenpaiValue(
  view: PlayerView,
  hand13: readonly Tile[],
  melds: readonly Meld[],
  cache: WinEvalCache = { entries: new Map() },
  minFan: number = DEFAULT_RULE_CONFIG.minFan,
): number {
  if (hand13.length !== 13 - 3 * melds.length) return 0;
  const waits = findWinningTiles(hand13, melds);
  if (waits.length === 0) return 0;
  const remaining = remainingCountsFor(view, hand13);
  let value = 0;
  for (const wait of waits) {
    const copies = remaining[tileToIndex(wait)] ?? 0;
    if (copies <= 0) continue;
    const evaluation = evaluateWinningCache(view, hand13, melds, wait, cache, minFan);
    const score = waitFanScore(evaluation);
    if (score > 0) value += copies * score;
  }
  return value;
}

/**
 * 非听牌形态的牌型潜力启发式：清/混一色、门清、对子/刻子、风牌/箭牌、
 * 花牌等只依赖本人手牌与公开花牌区，不读取任何隐藏信息。
 */
export function calculateHandPotential(
  view: PlayerView,
  concealed: readonly Tile[],
  melds: readonly MeldView[],
): number {
  const allTiles: Tile[] = [...concealed];
  for (const meld of melds) {
    if (meld.tiles !== null) allTiles.push(...meld.tiles);
  }
  let value = 0;

  const suitCounts = { m: 0, p: 0, s: 0, z: 0 };
  const counts = new Map<Tile, number>();
  for (const tile of allTiles) {
    suitCounts[tileSuit(tile)] += 1;
    counts.set(tile, (counts.get(tile) ?? 0) + 1);
  }
  const suitedSuits = (['m', 'p', 's'] as const).filter((suit) => suitCounts[suit] > 0);
  if (suitedSuits.length === 1) {
    value += suitCounts.z === 0 ? 24 : 16;
  } else if (suitedSuits.length === 2 && suitCounts.z === 0) {
    value += 4;
  }

  const hasOpenMeld = melds.some(
    (meld) => !(meld.kind === 'gang' && meld.gangKind === 'concealed'),
  );
  if (!hasOpenMeld) value += 10;

  let pairs = 0;
  let triplets = 0;
  for (const [tile, count] of counts) {
    if (count >= 2) pairs += 1;
    if (count >= 3) triplets += 1;
    if (count >= 2 && (tile === 'z1' || tile === 'z5' || tile === 'z6' || tile === 'z7')) {
      value += tile === 'z1' || tile === windTile(view.seatWind) ? 4 : 2;
    }
  }
  value += Math.min(pairs, 7) * 2;
  value += Math.min(triplets, 4) * 3;
  value += view.flowers[view.seat].length * 3;
  return value;
}

function windTile(wind: PlayerView['seatWind']): Tile {
  switch (wind) {
    case 'east':
      return 'z1';
    case 'south':
      return 'z2';
    case 'west':
      return 'z3';
    case 'north':
      return 'z4';
  }
}

/** 公开信息估计对手威胁（副露数、弃牌进度、牌墙剩余）。0..100。 */
export function calculateOpponentThreat(view: PlayerView, opponentSeat: SeatIndex): number {
  if (opponentSeat === view.seat) return 0;
  const melds = view.melds[opponentSeat] ?? [];
  const meldThreat = Math.min(melds.length, 4) * OPEN_MELD_WEIGHT;
  const discardCount = view.discards.filter((discard) => discard.seat === opponentSeat).length;
  const discardThreat = Math.max(0, discardCount - 6) * 3;
  const lateThreat =
    view.wallRemaining <= 16
      ? 18
      : view.wallRemaining <= 32
        ? 12
        : view.wallRemaining <= 48
          ? 6
          : 0;
  return Math.min(100, meldThreat + discardThreat + lateThreat);
}

/** 公开信息估计某张牌的危险度（越高越危险）；MCR 无振听，现物仅为较弱安全信号。 */
export function calculateTileDanger(view: PlayerView, tile: Tile): number {
  const suited = !isHonorTile(tile);
  const rank = suited ? tileRank(tile) : 0;
  const base = isHonorTile(tile) ? 2 : isTerminalTile(tile) ? 3 : 6;

  let visible = 0;
  for (const own of getOwnTiles(view)) if (own === tile) visible += 1;
  for (const seatMelds of view.melds) {
    for (const meld of seatMelds) {
      if (meld.tiles === null) continue;
      for (const meldTile of meld.tiles) if (meldTile === tile) visible += 1;
    }
  }
  for (const discard of view.discards) if (discard.tile === tile) visible += 1;
  const visibleRelief = Math.min(visible, 4) * VISIBLE_DANGER_RELIEF;

  let aggregate = 0;
  for (const opponent of [0, 1, 2, 3] as const) {
    if (opponent === view.seat) continue;
    const threat = calculateOpponentThreat(view, opponent);
    const weight = 0.35 + threat / 100;
    let local = base;
    const discardedByOpponent = view.discards.filter(
      (discard) => discard.seat === opponent && discard.tile === tile,
    ).length;
    // MCR 不实行振听：对手曾打过此牌只是弱安全信号，不代表绝对安全。
    local -= Math.min(discardedByOpponent, 2) * 1.4;

    if (suited) {
      const suit = tileSuit(tile);
      const opponentSuitMelds = (view.melds[opponent] ?? []).filter(
        (meld) => meld.tiles !== null && meld.tiles.some((meldTile) => tileSuit(meldTile) === suit),
      ).length;
      local += opponentSuitMelds * 2.4;

      const sameSuitDiscards = view.discards.filter(
        (discard) => discard.seat === opponent && tileSuit(discard.tile) === suit,
      ).length;
      local -= Math.min(sameSuitDiscards, 6) * 0.25;

      for (const delta of [-3, 3]) {
        const neighborRank = rank + delta;
        if (neighborRank < 1 || neighborRank > 9) continue;
        const neighbor = `${suit}${neighborRank}` as Tile;
        if (
          view.discards.some((discard) => discard.seat === opponent && discard.tile === neighbor)
        ) {
          // 筋牌启发式：对手打过相隔 3 的同花牌时略微安全（无振听，仅减弱危险度）。
          local -= 0.8;
        }
      }
    }
    local -= visibleRelief;
    local = clamp(local, 0, 12);
    aggregate += local * weight;
  }
  return aggregate;
}

function maxOpponentThreat(view: PlayerView): number {
  let max = 0;
  for (const seat of [0, 1, 2, 3] as const) {
    if (seat === view.seat) continue;
    max = Math.max(max, calculateOpponentThreat(view, seat));
  }
  return max;
}

function defenseWeight(view: PlayerView, shanten: number, threat: number): number {
  const base = shanten >= 3 ? 3.1 : shanten === 2 ? 2.1 : shanten === 1 ? 0.9 : 0.35;
  const threatFactor = 0.6 + threat / 100;
  const lateFactor = view.wallRemaining <= 32 ? 1.25 : 1;
  return base * threatFactor * lateFactor;
}

function sampleTile(remaining: readonly number[], rng: BotRng): Tile | null {
  let total = 0;
  for (const count of remaining) total += count;
  if (total <= 0) return null;
  let pick = rng.nextInt(total);
  for (let index = 0; index < remaining.length; index += 1) {
    pick -= remaining[index] ?? 0;
    if (pick < 0) return TILE_KINDS[index]!;
  }
  return null;
}

function shallowSimulation(
  view: PlayerView,
  hand13: readonly Tile[],
  melds: readonly MeldView[],
  meldCount: number,
  remaining: readonly number[],
  currentShanten: number,
  rng: BotRng,
  samples: number,
): number {
  if (currentShanten <= 0 || samples <= 0) return 0;
  let total = 0;
  let used = 0;
  for (let index = 0; index < samples; index += 1) {
    const draw = sampleTile(remaining, rng);
    if (draw === null) break;
    const drawnHand = [...hand13, draw];
    const nextShanten = calculateShantenForHand(drawnHand, meldCount);
    let step = (currentShanten - nextShanten) * 45;
    if (nextShanten <= 0) {
      step += 120 + calculateHandPotential(view, drawnHand, melds);
    } else {
      step += Math.max(0, 3 - nextShanten) * 8;
    }
    total += step;
    used += 1;
  }
  return used === 0 ? 0 : total / used;
}

function attackScore(
  shanten: number,
  ukeire: number,
  tenpaiValue: number,
  potential: number,
): number {
  if (shanten <= 0) return 900 + tenpaiValue;
  return (3 - shanten) * 180 + ukeire * 5 + potential * 4;
}

function scoreDiscardCandidate(
  view: PlayerView,
  candidate: Omit<HardDiscardCandidate, 'score'>,
  threat: number,
): number {
  const attack = attackScore(
    candidate.shanten,
    candidate.ukeire,
    candidate.tenpaiValue,
    candidate.potential,
  );
  const defense = candidate.danger * defenseWeight(view, candidate.shanten, threat) * 3;
  return Math.round(attack - defense + candidate.simulation * 2);
}

function evaluateDiscardOptions(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
  deadlineMs: number,
  cache: WinEvalCache,
  minFan: number,
): HardDiscardCandidate[] {
  const scored = evaluateDiscardCandidates(view, legalActions);
  if (scored.length === 0) return [];
  const ownTiles = getOwnTiles(view);
  const meldViews = ownMeldViews(view);
  const melds = toScoringMelds(meldViews);
  const meldCount = getOwnMeldCount(view);
  const minShanten = Math.min(...scored.map((item) => item.shanten));
  const threat = maxOpponentThreat(view);

  const baseCandidates: Omit<HardDiscardCandidate, 'score'>[] = [];
  for (const item of scored) {
    const hand = removeOneTile(ownTiles, item.action.tile);
    const remaining = remainingCountsFor(view, hand);
    const ukeire =
      item.shanten === minShanten ? calculateUkeire(hand, meldCount, item.shanten, remaining) : 0;
    const tenpaiValue =
      item.shanten <= 0 ? evaluateTenpaiValue(view, hand, melds, cache, minFan) : 0;
    const potential = item.shanten > 0 ? calculateHandPotential(view, hand, meldViews) : 0;
    const danger = calculateTileDanger(view, item.action.tile);
    baseCandidates.push({
      action: item.action,
      hand,
      shanten: item.shanten,
      ukeire,
      tenpaiValue,
      potential,
      simulation: 0,
      danger,
    });
  }
  const initial = baseCandidates
    .map((candidate) => ({
      candidate,
      preScore: attackScore(
        candidate.shanten,
        candidate.ukeire,
        candidate.tenpaiValue,
        candidate.potential,
      ),
    }))
    .sort((first, second) => {
      if (second.preScore !== first.preScore) return second.preScore - first.preScore;
      return first.candidate.action.tile.localeCompare(second.candidate.action.tile);
    });
  const simulationSamples = hardSimulationSamples(deadlineMs);
  const topForSimulation = new Set(
    initial.slice(0, MAX_SIMULATION_CANDIDATES).map((item) => item.candidate.action.tile),
  );

  const candidates: HardDiscardCandidate[] = [];
  for (const candidate of baseCandidates) {
    if (topForSimulation.has(candidate.action.tile) && candidate.shanten > 0) {
      const remaining = remainingCountsFor(view, candidate.hand);
      candidate.simulation = shallowSimulation(
        view,
        candidate.hand,
        meldViews,
        meldCount,
        remaining,
        candidate.shanten,
        rng,
        simulationSamples,
      );
    }
    candidates.push({ ...candidate, score: scoreDiscardCandidate(view, candidate, threat) });
  }
  return candidates;
}

function pickBestCandidate(
  candidates: readonly HardDiscardCandidate[],
  rng: BotRng,
): HardDiscardCandidate | null {
  if (candidates.length === 0) return null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate.score > bestScore) bestScore = candidate.score;
  }
  const tied = candidates.filter((candidate) => candidate.score === bestScore);
  return tied[rng.nextInt(tied.length)] ?? tied[0]!;
}

function bestDiscardAfterMeld(
  view: PlayerView,
  hand14: readonly Tile[],
  meldViews: readonly MeldView[],
  extraMeld: Meld,
  rng: BotRng,
  deadlineMs: number,
  cache: WinEvalCache,
  minFan: number,
): HardDiscardCandidate | null {
  const meldCount = meldViews.length + 1;
  const allMeldViews = [...meldViews];
  // 合成后的副露用于评估牌型潜力/门清；真正的番数估算仍以核心 Meld 为准。
  const syntheticView: MeldView =
    extraMeld.kind === 'chi'
      ? {
          kind: 'chi',
          tiles: [...extraMeld.tiles],
          claimedTile: extraMeld.claimedTile,
          fromSeat: extraMeld.fromSeat,
        }
      : extraMeld.kind === 'peng'
        ? { kind: 'peng', tiles: [...extraMeld.tiles], fromSeat: extraMeld.fromSeat }
        : {
            kind: 'gang',
            gangKind: extraMeld.gangKind,
            tiles: [...extraMeld.tiles],
            fromSeat: extraMeld.fromSeat,
          };
  allMeldViews.push(syntheticView);
  const melds = toScoringMelds(allMeldViews);
  const threat = maxOpponentThreat(view);
  const uniqueTiles = [...new Set(hand14)];
  const candidates: Omit<HardDiscardCandidate, 'score'>[] = [];
  for (const tile of uniqueTiles) {
    const hand = removeOneTile(hand14, tile);
    if (hand.length !== 13 - 3 * meldCount) continue;
    const remaining = remainingCountsFor(view, hand, [extraMeld]);
    const shanten = calculateShanten(hand, meldCount);
    const ukeire = calculateUkeire(hand, meldCount, shanten, remaining);
    const tenpaiValue = shanten <= 0 ? evaluateTenpaiValue(view, hand, melds, cache, minFan) : 0;
    const potential = shanten > 0 ? calculateHandPotential(view, hand, allMeldViews) : 0;
    const danger = calculateTileDanger(view, tile);
    candidates.push({
      action: { type: 'discard', tile },
      hand,
      shanten,
      ukeire,
      tenpaiValue,
      potential,
      simulation: 0,
      danger,
    });
  }
  if (candidates.length === 0) return null;
  const samples = hardSimulationSamples(deadlineMs);
  for (const candidate of candidates) {
    if (candidate.shanten > 0) {
      const remaining = remainingCountsFor(view, candidate.hand, [extraMeld]);
      candidate.simulation = shallowSimulation(
        view,
        candidate.hand,
        allMeldViews,
        meldCount,
        remaining,
        candidate.shanten,
        rng,
        samples,
      );
    }
  }
  const scored = candidates.map((candidate) => ({
    ...candidate,
    score: scoreDiscardCandidate(view, candidate, threat),
  }));
  return pickBestCandidate(scored, rng);
}

function passPositionScore(view: PlayerView, cache: WinEvalCache, minFan: number): number {
  const hand = [...view.hand];
  const meldViews = ownMeldViews(view);
  const melds = toScoringMelds(meldViews);
  const meldCount = meldViews.length;
  if (hand.length !== 13 - 3 * meldCount) return 0;
  const remaining = remainingCountsFor(view, hand);
  const shanten = calculateShanten(hand, meldCount);
  const ukeire = calculateUkeire(hand, meldCount, shanten, remaining);
  if (shanten <= 0) {
    return 900 + evaluateTenpaiValue(view, hand, melds, cache, minFan);
  }
  return attackScore(shanten, ukeire, 0, calculateHandPotential(view, hand, meldViews));
}

function makeClaimMeld(view: PlayerView, pendingTile: Tile, claim: Claim): Meld | null {
  const fromSeat = view.discards[view.discards.length - 1]?.seat ?? view.seat;
  if (claim.kind === 'chi') {
    const tiles = [pendingTile, claim.tiles[0], claim.tiles[1]] as [Tile, Tile, Tile];
    return { kind: 'chi', tiles, claimedTile: pendingTile, fromSeat };
  }
  if (claim.kind === 'peng') {
    return { kind: 'peng', tiles: [pendingTile, pendingTile, pendingTile], fromSeat };
  }
  if (claim.kind === 'gang') {
    return {
      kind: 'gang',
      gangKind: 'exposed',
      tiles: [pendingTile, pendingTile, pendingTile, pendingTile],
      fromSeat,
    };
  }
  return null;
}

function chooseHardClaim(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
  deadlineMs: number,
  cache: WinEvalCache,
  minFan: number,
): Action {
  const passAction =
    legalActions.find((action) => action.type === 'claim' && action.claim.kind === 'pass') ?? null;
  const nonPass = legalActions.filter(
    (action): action is ClaimAction => action.type === 'claim' && action.claim.kind !== 'pass',
  );
  if (nonPass.length === 0) {
    return passAction ?? fallbackAction(legalActions);
  }
  const pendingTile =
    view.discards.length > 0 ? (view.discards[view.discards.length - 1]?.tile ?? null) : null;
  if (pendingTile === null) {
    return passAction ?? fallbackAction(legalActions);
  }
  const passScore = passPositionScore(view, cache, minFan);
  const hand = [...view.hand];
  const meldViews = ownMeldViews(view);
  let bestAction: ClaimAction | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const action of nonPass) {
    const claim = action.claim;
    if (claim.kind === 'chi' || claim.kind === 'peng' || claim.kind === 'gang') {
      const meld = makeClaimMeld(view, pendingTile, claim);
      if (meld === null) continue;
      let remainingHand: Tile[];
      if (claim.kind === 'chi') {
        remainingHand = removeTiles(hand, claim.tiles);
      } else if (claim.kind === 'peng') {
        remainingHand = removeTiles(hand, [pendingTile, pendingTile]);
      } else {
        remainingHand = removeTiles(hand, [pendingTile, pendingTile, pendingTile]);
      }
      if (claim.kind === 'gang') {
        const meldCount = meldViews.length + 1;
        if (remainingHand.length !== 13 - 3 * meldCount) continue;
        const allMeldViews = [...meldViews];
        const syntheticView: MeldView = {
          kind: 'gang',
          gangKind: 'exposed',
          tiles: [...meld.tiles],
          fromSeat: meld.fromSeat,
        };
        allMeldViews.push(syntheticView);
        const scoringMelds = toScoringMelds(allMeldViews);
        const shanten = calculateShanten(remainingHand, meldCount);
        const remaining = remainingCountsFor(view, remainingHand, [meld]);
        const ukeire = calculateUkeire(remainingHand, meldCount, shanten, remaining);
        const tenpaiValue =
          shanten <= 0 ? evaluateTenpaiValue(view, remainingHand, scoringMelds, cache, minFan) : 0;
        const potential =
          shanten > 0 ? calculateHandPotential(view, remainingHand, allMeldViews) : 0;
        const score = attackScore(shanten, ukeire, tenpaiValue, potential);
        if (score > passScore + CLAIM_ACCEPT_MARGIN + 20 && score > bestScore) {
          bestScore = score;
          bestAction = action;
        }
        continue;
      }
      const afterMeldLength = 14 - 3 * (meldViews.length + 1);
      if (remainingHand.length !== afterMeldLength) continue;
      const result = bestDiscardAfterMeld(
        view,
        remainingHand,
        meldViews,
        meld,
        rng,
        deadlineMs,
        cache,
        minFan,
      );
      if (result !== null && result.score > passScore + CLAIM_ACCEPT_MARGIN) {
        if (result.score > bestScore) {
          bestScore = result.score;
          bestAction = action;
        }
      }
    }
  }
  return bestAction ?? passAction ?? fallbackAction(legalActions);
}

function chooseHardSelfGang(
  view: PlayerView,
  legalActions: readonly Action[],
  bestDiscard: HardDiscardCandidate,
  rng: BotRng,
  deadlineMs: number,
  cache: WinEvalCache,
  minFan: number,
): SelfGangAction | null {
  const ownTiles = getOwnTiles(view);
  const meldViews = ownMeldViews(view);
  const meldCount = meldViews.length;
  const threat = maxOpponentThreat(view);
  const samples = hardSimulationSamples(deadlineMs);
  let bestGang: SelfGangAction | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;

  for (const action of legalActions) {
    if (action.type !== 'selfGang') continue;
    let remainingHand: Tile[];
    let newMeldCount: number;
    let extraMeld: Meld;
    let syntheticView: MeldView;
    if (action.gangKind === 'concealed') {
      remainingHand = removeTiles(ownTiles, [action.tile, action.tile, action.tile, action.tile]);
      newMeldCount = meldCount + 1;
      extraMeld = {
        kind: 'gang',
        gangKind: 'concealed',
        tiles: [action.tile, action.tile, action.tile, action.tile],
        fromSeat: null,
      };
      syntheticView = {
        kind: 'gang',
        gangKind: 'concealed',
        tiles: [action.tile, action.tile, action.tile, action.tile],
        fromSeat: null,
      };
    } else {
      remainingHand = removeTiles(ownTiles, [action.tile]);
      newMeldCount = meldCount;
      extraMeld = {
        kind: 'gang',
        gangKind: 'added',
        tiles: [action.tile, action.tile, action.tile, action.tile],
        fromSeat: null,
      };
      syntheticView = {
        kind: 'gang',
        gangKind: 'added',
        tiles: [action.tile, action.tile, action.tile, action.tile],
        fromSeat: null,
      };
    }
    if (remainingHand.length !== 13 - 3 * newMeldCount) continue;
    const allMeldViews = [...meldViews, syntheticView];
    const scoringMelds = toScoringMelds(allMeldViews);
    const remaining = remainingCountsFor(view, remainingHand, [extraMeld]);
    const shanten = calculateShanten(remainingHand, newMeldCount);
    const ukeire = calculateUkeire(remainingHand, newMeldCount, shanten, remaining);
    const tenpaiValue =
      shanten <= 0 ? evaluateTenpaiValue(view, remainingHand, scoringMelds, cache, minFan) : 0;
    const potential = shanten > 0 ? calculateHandPotential(view, remainingHand, allMeldViews) : 0;
    const simulation =
      shanten > 0
        ? shallowSimulation(
            view,
            remainingHand,
            allMeldViews,
            newMeldCount,
            remaining,
            shanten,
            rng,
            samples,
          )
        : 0;
    const attack = attackScore(shanten, ukeire, tenpaiValue, potential) + simulation * 2;
    const score = Math.round(attack - threat * 0.1);
    if (score > bestDiscard.score + GANG_ACCEPT_MARGIN && score > bestScore) {
      bestScore = score;
      bestGang = action;
    }
  }
  return bestGang;
}

function chooseHardDiscard(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
  deadlineMs: number,
  cache: WinEvalCache,
  minFan: number,
): Action {
  const candidates = evaluateDiscardOptions(view, legalActions, rng, deadlineMs, cache, minFan);
  const bestDiscard = pickBestCandidate(candidates, rng);
  if (bestDiscard === null) {
    return fallbackAction(legalActions);
  }
  const bestGang = chooseHardSelfGang(
    view,
    legalActions,
    bestDiscard,
    rng,
    deadlineMs,
    cache,
    minFan,
  );
  return bestGang ?? bestDiscard.action;
}

export function chooseHardAction(
  view: PlayerView,
  legalActions: readonly Action[],
  rng: BotRng,
  deadlineMs: number,
  minFan: number = DEFAULT_RULE_CONFIG.minFan,
): Action {
  const win = legalActions.find(isImmediateWin);
  if (win) return win;
  if (legalActions.some((action) => action.type === 'claim')) {
    const cache: WinEvalCache = { entries: new Map() };
    return chooseHardClaim(view, legalActions, rng, deadlineMs, cache, minFan);
  }
  const discards = uniqueDiscardActions(legalActions);
  if (discards.length === 0) {
    return fallbackAction(legalActions);
  }
  const cache: WinEvalCache = { entries: new Map() };
  return chooseHardDiscard(view, legalActions, rng, deadlineMs, cache, minFan);
}
