import {
  canWinByRobbing,
  chooseWinningClaim,
  getClaimActionsForSeat,
  getDiscardClaims,
  getEligibleSeatOrder,
} from './claims';
import { GameRuleError } from './errors';
import { calculateShanten, findWinningTiles, getWinPatterns } from './hand';
import { shuffleTiles } from './rng';
import { isValidRuleConfig } from './ruleConfig';
import { evaluateWin, getVisibleTiles } from './scoring';
import {
  countTiles,
  createTileSet,
  FLOWER_COUNT,
  FLOWER_TILES,
  isFlowerTile,
  isTile,
  nextSeat,
  seatWind as computeSeatWind,
  sortTiles,
  TILE_COUNT,
  TILE_KINDS,
  tileToIndex,
  type FlowerTile,
  type SeatIndex,
  type Tile,
  type WallTile,
} from './tiles';
import type {
  Action,
  Claim,
  DrawSource,
  GameEvent,
  GameState,
  HandEnd,
  HandWinner,
  MeldView,
  PendingClaims,
  PlayerView,
  RuleConfig,
  SettlementResult,
} from './types';

const SEAT_INDICES: readonly SeatIndex[] = [0, 1, 2, 3];

function isSeatIndex(value: number): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function settleWinState(
  state: GameState,
  winner: HandWinner,
  context: { selfDrawAfterKong: boolean; isLastTileWin: boolean; visibleTiles: Tile[] },
): SettlementResult {
  const evaluation = evaluateWin({
    concealed: state.hands[winner.seat],
    melds: state.melds[winner.seat],
    winningTile: winner.winningTile,
    winType: winner.winType,
    fromSeat: winner.fromSeat,
    roundWind: state.roundWind,
    seatWind: computeSeatWind(state.dealerSeat, winner.seat),
    selfDrawAfterKong: context.selfDrawAfterKong,
    isLastTileWin: context.isLastTileWin,
    visibleTiles: context.visibleTiles,
    flowers: state.flowers[winner.seat],
    minFan: state.config.minFan,
  });
  if (!evaluation.meetsMinFan) {
    throw new GameRuleError('ILLEGAL_ACTION', `番数不足 ${state.config.minFan} 番，不能和牌`);
  }
  const totalFan = evaluation.totalFan;
  const scoreChanges: [number, number, number, number] = [0, 0, 0, 0];
  if (winner.winType === 'self_draw') {
    const payment = 8 + totalFan;
    for (const seat of SEAT_INDICES) {
      scoreChanges[seat] = seat === winner.seat ? 3 * payment : -payment;
    }
  } else {
    const fromSeat = winner.fromSeat;
    if (fromSeat === null || fromSeat === winner.seat) {
      throw new GameRuleError('INVALID_STATE', '点和/抢杠和缺少放炮者');
    }
    scoreChanges[winner.seat] = 24 + totalFan;
    scoreChanges[fromSeat] = -(8 + totalFan);
    for (const seat of SEAT_INDICES) {
      if (seat !== winner.seat && seat !== fromSeat) {
        scoreChanges[seat] = -8;
      }
    }
  }
  for (const seat of SEAT_INDICES) {
    state.scores[seat] += scoreChanges[seat];
  }
  const settlement: SettlementResult = {
    type: 'win',
    winner: {
      seat: winner.seat,
      winType: winner.winType,
      winningTile: winner.winningTile,
      fromSeat: winner.fromSeat,
      fanItems: evaluation.fanItems,
      totalFan,
      basePoints: 8,
      scoreChanges: [...scoreChanges] as [number, number, number, number],
    },
    scoreChanges,
    nextDealerSeat: nextSeat(state.dealerSeat),
  };
  state.settlement = settlement;
  return settlement;
}

function settleDrawState(state: GameState): SettlementResult {
  const settlement: SettlementResult = {
    type: 'draw',
    winner: null,
    scoreChanges: [0, 0, 0, 0],
    nextDealerSeat: nextSeat(state.dealerSeat),
  };
  state.settlement = settlement;
  return settlement;
}

function removeTilesFromHand(hand: readonly Tile[], tile: Tile, count: number): Tile[] {
  const remaining: Tile[] = [];
  let removed = 0;
  for (const item of hand) {
    if (item === tile && removed < count) {
      removed += 1;
      continue;
    }
    remaining.push(item);
  }
  if (removed !== count) {
    throw new GameRuleError('ILLEGAL_ACTION', `手牌中没有足够的 ${tile}`);
  }
  return remaining;
}

function removeOneCopy(tiles: readonly Tile[], tile: Tile): Tile[] {
  const remaining: Tile[] = [];
  let removed = false;
  for (const item of tiles) {
    if (!removed && item === tile) {
      removed = true;
      continue;
    }
    remaining.push(item);
  }
  if (!removed) {
    throw new RangeError(`手牌中没有 ${tile}`);
  }
  return remaining;
}

function mergeDrawnIntoHand(state: GameState, seat: SeatIndex): void {
  const drawn = state.drawnTiles[seat];
  if (drawn !== null) {
    state.hands[seat] = sortTiles([...state.hands[seat], drawn]);
    state.drawnTiles[seat] = null;
  }
}

function countInHand(hand: readonly Tile[], tile: Tile): number {
  let count = 0;
  for (const item of hand) {
    if (item === tile) count += 1;
  }
  return count;
}

function sortFlowers(flowers: readonly FlowerTile[]): FlowerTile[] {
  return [...flowers].sort((a, b) => FLOWER_TILES.indexOf(a) - FLOWER_TILES.indexOf(b));
}

/** 从牌墙尾取一张普通牌；途中遇到花牌时交给回调亮出并继续补牌。 */
function takeNormalFromTail(wall: WallTile[], onFlower: (flower: FlowerTile) => void): Tile | null {
  while (wall.length > 0) {
    const tile = wall.pop()!;
    if (isFlowerTile(tile)) {
      onFlower(tile);
      continue;
    }
    return tile;
  }
  return null;
}

/** 从牌墙头取一张普通牌；若为花牌则亮出并从牌墙尾连续补牌。 */
function takeNormalFromHead(wall: WallTile[], onFlower: (flower: FlowerTile) => void): Tile | null {
  const tile = wall.shift();
  if (tile === undefined) {
    return null;
  }
  if (!isFlowerTile(tile)) {
    return tile;
  }
  onFlower(tile);
  return takeNormalFromTail(wall, onFlower);
}

/** 发牌并完成起手补花与庄家第一张摸牌，直接进入庄家出牌阶段（标准 144 张含 8 花牌）。 */
export function createGame(config: RuleConfig, seed: number, dealerSeat: SeatIndex = 0): GameState {
  if (!isValidRuleConfig(config)) {
    throw new RangeError('规则配置不合法');
  }
  if (!isSeatIndex(dealerSeat)) {
    throw new RangeError(`庄家座位不合法：${String(dealerSeat)}`);
  }
  const { tiles: shuffled, rngState } = shuffleTiles(createTileSet(), seed);
  const wall: WallTile[] = [...shuffled];
  const hands: [Tile[], Tile[], Tile[], Tile[]] = [[], [], [], []];
  const flowers: [FlowerTile[], FlowerTile[], FlowerTile[], FlowerTile[]] = [[], [], [], []];

  for (let round = 0; round < 13; round += 1) {
    for (const seat of SEAT_INDICES) {
      const tile = wall.shift();
      if (tile === undefined) {
        throw new Error('发牌时牌墙不足');
      }
      if (isFlowerTile(tile)) {
        flowers[seat].push(tile);
      } else {
        hands[seat].push(tile);
      }
    }
  }

  // 起手补花：从庄家开始按逆时针顺序，先把起手花牌亮出并从牌墙尾补牌。
  for (let offset = 0; offset < 4; offset += 1) {
    const seat = ((dealerSeat + offset) % 4) as SeatIndex;
    while (hands[seat].length < 13) {
      const replacement = takeNormalFromTail(wall, (flower) => flowers[seat].push(flower));
      if (replacement === null) {
        throw new Error('发牌时牌墙不足');
      }
      hands[seat].push(replacement);
    }
    hands[seat] = sortTiles(hands[seat]);
    flowers[seat] = sortFlowers(flowers[seat]);
  }

  const drawnTiles: [Tile | null, Tile | null, Tile | null, Tile | null] = [null, null, null, null];
  const firstTile = takeNormalFromHead(wall, (flower) => flowers[dealerSeat].push(flower));
  if (firstTile === null) {
    throw new Error('发牌时牌墙不足');
  }
  flowers[dealerSeat] = sortFlowers(flowers[dealerSeat]);
  drawnTiles[dealerSeat] = firstTile;
  const drawSources: [DrawSource | null, DrawSource | null, DrawSource | null, DrawSource | null] =
    [null, null, null, null];
  drawSources[dealerSeat] = 'wall';

  const state: GameState = {
    config: { ...config },
    seed,
    rngState,
    dealerSeat,
    roundWind: 'east',
    currentSeat: dealerSeat,
    phase: 'discard',
    wall,
    hands,
    flowers,
    drawnTiles,
    drawSources,
    melds: [[], [], [], []],
    discards: [],
    scores: [0, 0, 0, 0],
    pendingClaims: null,
    end: null,
    settlement: null,
    actionSeq: 0,
  };
  assertValidGameState(state);
  return state;
}

export function getLegalActions(state: GameState, seat: SeatIndex): Action[] {
  if (!isSeatIndex(seat) || state.phase === 'ended') {
    return [];
  }

  if (state.phase === 'claim') {
    const pending = state.pendingClaims;
    if (!pending) return [];
    if (!pending.eligibleSeats.includes(seat)) return [];
    if (pending.responses[seat] !== null) return [];
    return getClaimActionsForSeat(state, pending, seat);
  }

  if (seat !== state.currentSeat) {
    return [];
  }

  const actions: Action[] = [];
  const drawn = state.drawnTiles[seat];
  const concealed = drawn === null ? state.hands[seat] : [...state.hands[seat], drawn];

  if (drawn !== null) {
    if (getWinPatterns(concealed, state.melds[seat]).any) {
      const evaluation = evaluateWin({
        concealed,
        melds: state.melds[seat],
        winningTile: drawn,
        winType: 'self_draw',
        fromSeat: null,
        roundWind: state.roundWind,
        seatWind: computeSeatWind(state.dealerSeat, seat),
        selfDrawAfterKong: state.drawSources[seat] === 'kong',
        isLastTileWin: state.wall.length === 0,
        visibleTiles: getVisibleTiles(state),
        flowers: state.flowers[seat],
        minFan: state.config.minFan,
      });
      if (evaluation.meetsMinFan) {
        actions.push({ type: 'selfHu' });
      }
    }

    if (state.wall.length > 0) {
      const counts = countTiles(concealed);
      for (let index = 0; index < TILE_COUNT; index += 1) {
        if ((counts[index] ?? 0) >= 4) {
          actions.push({
            type: 'selfGang',
            gangKind: 'concealed',
            tile: TILE_KINDS[index]!,
          });
        }
      }
      for (const meld of state.melds[seat]) {
        if (meld.kind === 'peng' && countInHand(concealed, meld.tiles[0]) > 0) {
          actions.push({
            type: 'selfGang',
            gangKind: 'added',
            tile: meld.tiles[0],
          });
        }
      }
    }
  }

  for (const tile of sortTiles([...new Set(concealed)])) {
    actions.push({ type: 'discard', tile });
  }
  return actions;
}

function actionsEqual(first: Action, second: Action): boolean {
  if (first.type !== second.type) {
    return false;
  }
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
    case 'claim': {
      if (second.type !== 'claim') return false;
      const a = first.claim;
      const b = second.claim;
      if (a.kind !== b.kind) return false;
      if (a.kind === 'chi' && b.kind === 'chi') {
        return (
          (a.tiles[0] === b.tiles[0] && a.tiles[1] === b.tiles[1]) ||
          (a.tiles[0] === b.tiles[1] && a.tiles[1] === b.tiles[0])
        );
      }
      return true;
    }
  }
}

function exposeFlower(
  state: GameState,
  seat: SeatIndex,
  flower: FlowerTile,
  events: GameEvent[],
): void {
  state.flowers[seat] = sortFlowers([...state.flowers[seat], flower]);
  events.push({ type: 'flowerExposed', seat, tile: flower, visibleTo: 'public' });
}

function finishExhaustedDraw(state: GameState, seat: SeatIndex, events: GameEvent[]): false {
  state.phase = 'ended';
  state.end = { type: 'draw', reason: 'wall_exhausted' };
  state.drawnTiles[seat] = null;
  state.drawSources[seat] = null;
  state.pendingClaims = null;
  const settlement = settleDrawState(state);
  events.push({ type: 'handEnded', end: state.end, settlement, visibleTo: 'public' });
  return false;
}

/** 杠后从牌墙尾补牌；若途中亮出花牌，最终普通牌来源记为 flower（不计杠上开花）。 */
function drawKongReplacement(state: GameState, seat: SeatIndex, events: GameEvent[]): boolean {
  let sawFlower = false;
  const tile = takeNormalFromTail(state.wall, (flower) => {
    sawFlower = true;
    exposeFlower(state, seat, flower, events);
  });
  if (tile === null) {
    return finishExhaustedDraw(state, seat, events);
  }
  const source: DrawSource = sawFlower ? 'flower' : 'kong';
  state.drawnTiles[seat] = tile;
  state.drawSources[seat] = source;
  events.push({ type: 'drawn', seat, tile, source, visibleTo: [seat] });
  return true;
}

function drawNormalTileFromWall(state: GameState, seat: SeatIndex, events: GameEvent[]): boolean {
  let sawFlower = false;
  const tile = takeNormalFromHead(state.wall, (flower) => {
    sawFlower = true;
    exposeFlower(state, seat, flower, events);
  });
  if (tile === null) {
    return finishExhaustedDraw(state, seat, events);
  }
  const source: DrawSource = sawFlower ? 'flower' : 'wall';
  state.drawnTiles[seat] = tile;
  state.drawSources[seat] = source;
  events.push({ type: 'drawn', seat, tile, source, visibleTo: [seat] });
  return true;
}

function advanceToNextSeat(state: GameState, events: GameEvent[]): void {
  const next = nextSeat(state.currentSeat);
  state.currentSeat = next;
  state.pendingClaims = null;
  state.phase = 'discard';
  drawNormalTileFromWall(state, next, events);
}

function applyDiscard(state: GameState, seat: SeatIndex, tile: Tile, events: GameEvent[]): void {
  const drawn = state.drawnTiles[seat];
  const fromLastTileDraw = drawn === tile && state.wall.length === 0;
  if (drawn === tile) {
    state.drawnTiles[seat] = null;
  } else {
    state.hands[seat] = removeTilesFromHand(state.hands[seat], tile, 1);
  }

  if (state.drawnTiles[seat] !== null) {
    mergeDrawnIntoHand(state, seat);
  } else {
    state.hands[seat] = sortTiles(state.hands[seat]);
  }
  state.drawSources[seat] = null;

  state.discards.push({ tile, seat, turn: state.actionSeq, fromLastTileDraw });
  events.push({ type: 'discarded', seat, tile, visibleTo: 'public' });

  const eligibleSeats: SeatIndex[] = [];
  for (const other of getEligibleSeatOrder(seat)) {
    if (getDiscardClaims(state, other, tile, seat).length > 0) {
      eligibleSeats.push(other);
    }
  }

  if (eligibleSeats.length === 0) {
    advanceToNextSeat(state, events);
    return;
  }

  const pending: PendingClaims = {
    kind: 'discard',
    tile,
    fromSeat: seat,
    discardIndex: state.discards.length - 1,
    meldIndex: null,
    eligibleSeats,
    responses: [null, null, null, null],
  };
  state.pendingClaims = pending;
  state.phase = 'claim';
}

function applySelfHu(state: GameState, seat: SeatIndex, events: GameEvent[]): void {
  const winningTile = state.drawnTiles[seat];
  if (winningTile === null) {
    throw new GameRuleError('ILLEGAL_ACTION', '没有摸牌时不能自摸和');
  }
  const selfDrawAfterKong = state.drawSources[seat] === 'kong';
  const isLastTileWin = state.wall.length === 0;
  mergeDrawnIntoHand(state, seat);
  state.drawSources[seat] = null;
  const winner: HandWinner = {
    seat,
    winType: 'self_draw',
    winningTile,
    fromSeat: null,
  };
  const settlement = settleWinState(state, winner, {
    selfDrawAfterKong,
    isLastTileWin,
    visibleTiles: getVisibleTiles(state),
  });
  const end: HandEnd = { type: 'win', winner };
  state.phase = 'ended';
  state.end = end;
  state.currentSeat = seat;
  state.pendingClaims = null;
  events.push({ type: 'handEnded', end, settlement, visibleTo: 'public' });
}

function completeAddedGang(
  state: GameState,
  seat: SeatIndex,
  meldIndex: number,
  tile: Tile,
  events: GameEvent[],
): void {
  const meld = state.melds[seat][meldIndex];
  if (!meld || meld.kind !== 'peng') {
    throw new GameRuleError('INVALID_STATE', '补杠需要已碰的刻子');
  }
  state.melds[seat][meldIndex] = {
    kind: 'gang',
    gangKind: 'added',
    tiles: [tile, tile, tile, tile],
    fromSeat: meld.fromSeat,
  };
  events.push({ type: 'gangDeclared', seat, gangKind: 'added', tile, visibleTo: 'public' });
  state.phase = 'discard';
  state.currentSeat = seat;
  state.pendingClaims = null;
  drawKongReplacement(state, seat, events);
}

function applySelfGang(
  state: GameState,
  seat: SeatIndex,
  gangKind: 'concealed' | 'added',
  tile: Tile,
  events: GameEvent[],
): void {
  if (state.wall.length === 0) {
    throw new GameRuleError('ILLEGAL_ACTION', '牌墙为空时不能杠牌');
  }

  mergeDrawnIntoHand(state, seat);
  state.drawSources[seat] = null;

  if (gangKind === 'concealed') {
    state.hands[seat] = sortTiles(removeTilesFromHand(state.hands[seat], tile, 4));
    state.melds[seat].push({
      kind: 'gang',
      gangKind: 'concealed',
      tiles: [tile, tile, tile, tile],
      fromSeat: null,
    });
    events.push({
      type: 'gangDeclared',
      seat,
      gangKind: 'concealed',
      tile: null,
      visibleTo: 'public',
    });
    state.phase = 'discard';
    state.currentSeat = seat;
    state.pendingClaims = null;
    drawKongReplacement(state, seat, events);
    return;
  }

  const meldIndex = state.melds[seat].findIndex(
    (meld) => meld.kind === 'peng' && meld.tiles[0] === tile,
  );
  if (meldIndex === -1) {
    throw new GameRuleError('ILLEGAL_ACTION', `没有可以补杠的 ${tile} 碰副露`);
  }
  state.hands[seat] = sortTiles(removeTilesFromHand(state.hands[seat], tile, 1));

  const eligibleSeats = state.config.allowRobbingKong
    ? getEligibleSeatOrder(seat).filter((other) => canWinByRobbing(state, other, tile, seat))
    : [];

  if (eligibleSeats.length > 0) {
    state.pendingClaims = {
      kind: 'robbing_kong',
      tile,
      fromSeat: seat,
      discardIndex: null,
      meldIndex,
      eligibleSeats,
      responses: [null, null, null, null],
    };
    state.phase = 'claim';
    state.currentSeat = seat;
    return;
  }

  completeAddedGang(state, seat, meldIndex, tile, events);
}

function resolveDiscardClaim(
  state: GameState,
  pending: PendingClaims,
  seat: SeatIndex,
  claim: Claim,
  events: GameEvent[],
): void {
  if (claim.kind === 'hu') {
    const lastDiscard = state.discards[state.discards.length - 1];
    const visibleTiles = getVisibleTiles(state, state.discards.length - 1);
    state.discards.pop();
    state.hands[seat] = sortTiles([...state.hands[seat], pending.tile]);
    state.drawSources[seat] = null;
    const winner: HandWinner = {
      seat,
      winType: 'discard',
      winningTile: pending.tile,
      fromSeat: pending.fromSeat,
    };
    const settlement = settleWinState(state, winner, {
      selfDrawAfterKong: false,
      isLastTileWin: lastDiscard?.fromLastTileDraw ?? false,
      visibleTiles,
    });
    const end: HandEnd = { type: 'win', winner };
    state.phase = 'ended';
    state.end = end;
    state.currentSeat = seat;
    state.pendingClaims = null;
    events.push({
      type: 'claimed',
      seat,
      claim: 'hu',
      tile: pending.tile,
      fromSeat: pending.fromSeat,
      visibleTo: 'public',
    });
    events.push({ type: 'handEnded', end, settlement, visibleTo: 'public' });
    return;
  }

  if (claim.kind === 'chi') {
    state.hands[seat] = removeTilesFromHand(state.hands[seat], claim.tiles[0], 1);
    state.hands[seat] = removeTilesFromHand(state.hands[seat], claim.tiles[1], 1);
    state.hands[seat] = sortTiles(state.hands[seat]);
    const meldTiles = sortTiles([pending.tile, claim.tiles[0], claim.tiles[1]]) as [
      Tile,
      Tile,
      Tile,
    ];
    state.melds[seat].push({
      kind: 'chi',
      tiles: meldTiles,
      claimedTile: pending.tile,
      fromSeat: pending.fromSeat,
    });
    state.discards.pop();
    state.drawSources[seat] = null;
    state.phase = 'discard';
    state.currentSeat = seat;
    state.pendingClaims = null;
    events.push({
      type: 'claimed',
      seat,
      claim: 'chi',
      tile: pending.tile,
      fromSeat: pending.fromSeat,
      visibleTo: 'public',
    });
    return;
  }

  if (claim.kind === 'peng') {
    state.hands[seat] = sortTiles(removeTilesFromHand(state.hands[seat], pending.tile, 2));
    state.melds[seat].push({
      kind: 'peng',
      tiles: [pending.tile, pending.tile, pending.tile],
      fromSeat: pending.fromSeat,
    });
    state.discards.pop();
    state.drawSources[seat] = null;
    state.phase = 'discard';
    state.currentSeat = seat;
    state.pendingClaims = null;
    events.push({
      type: 'claimed',
      seat,
      claim: 'peng',
      tile: pending.tile,
      fromSeat: pending.fromSeat,
      visibleTo: 'public',
    });
    return;
  }

  if (claim.kind === 'gang') {
    state.hands[seat] = sortTiles(removeTilesFromHand(state.hands[seat], pending.tile, 3));
    state.melds[seat].push({
      kind: 'gang',
      gangKind: 'exposed',
      tiles: [pending.tile, pending.tile, pending.tile, pending.tile],
      fromSeat: pending.fromSeat,
    });
    state.discards.pop();
    state.drawSources[seat] = null;
    state.pendingClaims = null;
    state.phase = 'discard';
    state.currentSeat = seat;
    events.push({
      type: 'claimed',
      seat,
      claim: 'gang',
      tile: pending.tile,
      fromSeat: pending.fromSeat,
      visibleTo: 'public',
    });
    drawKongReplacement(state, seat, events);
  }
}

function applyClaimResponse(
  state: GameState,
  seat: SeatIndex,
  claim: Claim,
  events: GameEvent[],
): void {
  const pending = state.pendingClaims;
  if (!pending) {
    throw new GameRuleError('INVALID_STATE', '当前没有待处理的响应');
  }
  pending.responses[seat] = claim;

  const allResponded = pending.eligibleSeats.every(
    (candidate) => pending.responses[candidate] !== null,
  );
  if (!allResponded) {
    return;
  }

  const winner = chooseWinningClaim(pending);

  if (pending.kind === 'discard') {
    if (!winner) {
      advanceToNextSeat(state, events);
      return;
    }
    resolveDiscardClaim(state, pending, winner.seat, winner.claim, events);
    return;
  }

  if (winner && winner.claim.kind === 'hu') {
    const fromSeat = pending.fromSeat;
    const visibleTiles = getVisibleTiles(state);
    state.hands[winner.seat] = sortTiles([...state.hands[winner.seat], pending.tile]);
    state.drawSources[winner.seat] = null;
    const winnerInfo: HandWinner = {
      seat: winner.seat,
      winType: 'robbing_kong',
      winningTile: pending.tile,
      fromSeat,
    };
    const settlement = settleWinState(state, winnerInfo, {
      selfDrawAfterKong: false,
      isLastTileWin: false,
      visibleTiles,
    });
    const end: HandEnd = { type: 'win', winner: winnerInfo };
    state.phase = 'ended';
    state.end = end;
    state.currentSeat = winner.seat;
    state.pendingClaims = null;
    events.push({
      type: 'claimed',
      seat: winner.seat,
      claim: 'hu',
      tile: pending.tile,
      fromSeat,
      visibleTo: 'public',
    });
    events.push({ type: 'handEnded', end, settlement, visibleTo: 'public' });
    return;
  }

  if (pending.meldIndex === null) {
    throw new GameRuleError('INVALID_STATE', '抢杠响应缺少补杠副露索引');
  }
  completeAddedGang(state, pending.fromSeat, pending.meldIndex, pending.tile, events);
}

export function applyAction(
  state: GameState,
  seat: SeatIndex,
  action: Action,
): { state: GameState; events: GameEvent[] } {
  if (!isSeatIndex(seat)) {
    throw new GameRuleError('NOT_YOUR_TURN', '座位不合法');
  }
  if (state.phase === 'ended') {
    throw new GameRuleError('INVALID_STATE', '牌局已经结束');
  }

  const isDiscardPhaseAction =
    action.type === 'discard' || action.type === 'selfHu' || action.type === 'selfGang';
  const isClaimPhaseAction = action.type === 'claim';

  if (state.phase === 'discard' && !isDiscardPhaseAction) {
    throw new GameRuleError('INVALID_STATE', '当前是出牌阶段，不能提交响应');
  }
  if (state.phase === 'claim' && !isClaimPhaseAction) {
    throw new GameRuleError('INVALID_STATE', '当前是响应阶段，只能提交响应');
  }

  if (state.phase === 'discard') {
    if (seat !== state.currentSeat) {
      throw new GameRuleError('NOT_YOUR_TURN', '当前不是该座位行动');
    }
  } else {
    const pending = state.pendingClaims;
    if (!pending) {
      throw new GameRuleError('INVALID_STATE', '缺少待处理响应');
    }
    if (!pending.eligibleSeats.includes(seat)) {
      throw new GameRuleError('NOT_YOUR_TURN', '该座位当前没有可响应动作');
    }
    if (pending.responses[seat] !== null) {
      throw new GameRuleError('ILLEGAL_ACTION', '该座位已经提交过响应');
    }
  }

  const legal = getLegalActions(state, seat);
  if (!legal.some((candidate) => actionsEqual(candidate, action))) {
    throw new GameRuleError('ILLEGAL_ACTION', '动作在当前牌局状态下不合法');
  }

  const next = cloneJson(state);
  next.actionSeq += 1;
  const events: GameEvent[] = [];

  if (next.phase === 'discard') {
    if (action.type === 'discard') {
      applyDiscard(next, seat, action.tile, events);
    } else if (action.type === 'selfHu') {
      applySelfHu(next, seat, events);
    } else if (action.type === 'selfGang') {
      applySelfGang(next, seat, action.gangKind, action.tile, events);
    }
  } else if (action.type === 'claim') {
    applyClaimResponse(next, seat, action.claim, events);
  }

  return { state: next, events };
}

export function getPlayerView(state: GameState, seat: SeatIndex): PlayerView {
  const melds: [MeldView[], MeldView[], MeldView[], MeldView[]] = [[], [], [], []];
  for (const owner of SEAT_INDICES) {
    for (const meld of state.melds[owner]) {
      if (meld.kind === 'chi') {
        melds[owner].push({
          kind: 'chi',
          tiles: [...meld.tiles],
          claimedTile: meld.claimedTile,
          fromSeat: meld.fromSeat,
        });
      } else if (meld.kind === 'peng') {
        melds[owner].push({
          kind: 'peng',
          tiles: [...meld.tiles],
          fromSeat: meld.fromSeat,
        });
      } else {
        const revealTiles =
          owner === seat || meld.gangKind !== 'concealed' || state.phase === 'ended';
        melds[owner].push({
          kind: 'gang',
          gangKind: meld.gangKind,
          tiles: revealTiles ? [...meld.tiles] : null,
          fromSeat: meld.fromSeat,
        });
      }
    }
  }

  const revealedHands: [Tile[], Tile[], Tile[], Tile[]] | null =
    state.phase === 'ended'
      ? [[...state.hands[0]], [...state.hands[1]], [...state.hands[2]], [...state.hands[3]]]
      : null;
  const flowers: [FlowerTile[], FlowerTile[], FlowerTile[], FlowerTile[]] = [
    [...state.flowers[0]],
    [...state.flowers[1]],
    [...state.flowers[2]],
    [...state.flowers[3]],
  ];

  return {
    seat,
    dealerSeat: state.dealerSeat,
    roundWind: state.roundWind,
    seatWind: computeSeatWind(state.dealerSeat, seat),
    hand: [...state.hands[seat]],
    drawnTile: state.drawnTiles[seat],
    flowers,
    melds,
    discards: state.discards.map((discard) => ({ ...discard })),
    wallRemaining: state.wall.length,
    scores: [...state.scores] as [number, number, number, number],
    currentSeat: state.currentSeat,
    phase: state.phase,
    legalActions: getLegalActions(state, seat),
    end: state.end ? cloneJson(state.end) : null,
    settlement: state.settlement ? cloneJson(state.settlement) : null,
    revealedHands,
  };
}

/** 计算某个座位当前手牌的向听数；摸牌后已和牌返回 -1，可在出牌后取最优向听。 */
export function getShanten(state: GameState, seat: SeatIndex): number {
  const meldCount = state.melds[seat].length;
  const drawn = state.drawnTiles[seat];
  const total = drawn === null ? state.hands[seat] : [...state.hands[seat], drawn];

  if (total.length === 14 - 3 * meldCount) {
    if (getWinPatterns(total, state.melds[seat]).any) {
      return -1;
    }
    let best = Number.POSITIVE_INFINITY;
    for (const tile of new Set(total)) {
      const remaining = removeOneCopy(total, tile);
      best = Math.min(best, calculateShanten(remaining, meldCount));
    }
    return best;
  }

  if (total.length === 13 - 3 * meldCount) {
    return calculateShanten(total, meldCount);
  }

  throw new RangeError(`无法计算向听数：手牌共 ${total.length} 张，副露 ${meldCount} 个`);
}

/** 查询某个座位在 13 张手牌形态下的听牌张（使用 hand，不含 drawnTile）。 */
export function getWinningTiles(state: GameState, seat: SeatIndex): Tile[] {
  return findWinningTiles(state.hands[seat], state.melds[seat]);
}

export const getWaitingTiles = getWinningTiles;

/** 下一局庄家：国标每局轮换到下家（不连庄）；仅结束且结算完成后可调用。 */
export function getNextDealerSeat(state: GameState): SeatIndex {
  if (state.phase !== 'ended' || state.settlement === null) {
    throw new GameRuleError('INVALID_STATE', '牌局尚未结束，无法获取下一局庄家');
  }
  return state.settlement.nextDealerSeat;
}

function addTileToCounts(counts: number[], tile: Tile, context: string): void {
  if (!isTile(tile)) {
    throw new Error(`${context} 出现未知牌码：${String(tile)}`);
  }
  const index = tileToIndex(tile);
  counts[index] = (counts[index] ?? 0) + 1;
  if (counts[index]! > 4) {
    throw new Error(`${context} 中牌 ${tile} 超过 4 张`);
  }
}

function validateSettlement(state: GameState, settlement: SettlementResult): void {
  if (settlement.nextDealerSeat !== nextSeat(state.dealerSeat)) {
    throw new Error('下一局庄家必须为当前庄家的下家（国标轮庄）');
  }
  if (
    settlement.scoreChanges.length !== 4 ||
    settlement.scoreChanges.some((value) => !Number.isInteger(value)) ||
    settlement.scoreChanges.reduce((sum, value) => sum + value, 0) !== 0
  ) {
    throw new Error('结算分数变化必须为 4 个整数且总和为 0');
  }
  if (state.end === null) {
    throw new Error('结算缺少 end');
  }
  if (state.end.type === 'draw') {
    if (
      settlement.type !== 'draw' ||
      settlement.winner !== null ||
      settlement.scoreChanges.some((value) => value !== 0)
    ) {
      throw new Error('流局结算必须无胜者且分数变化全为 0');
    }
    return;
  }
  if (settlement.type !== 'win' || settlement.winner === null) {
    throw new Error('和牌结算必须有胜者');
  }

  const winner = settlement.winner;
  const endWinner = state.end.winner;
  if (
    winner.seat !== endWinner.seat ||
    winner.winType !== endWinner.winType ||
    winner.winningTile !== endWinner.winningTile ||
    winner.fromSeat !== endWinner.fromSeat
  ) {
    throw new Error('结算胜者与 end.winner 不一致');
  }
  if (winner.basePoints !== 8) {
    throw new Error('MCR 底分必须为 8');
  }
  if (!Number.isInteger(winner.totalFan) || winner.totalFan < state.config.minFan) {
    throw new Error(`和牌番数 ${winner.totalFan} 未达到起和门槛 ${state.config.minFan}`);
  }
  const fanSum = winner.fanItems.reduce((sum, item) => sum + item.fan, 0);
  if (fanSum !== winner.totalFan) {
    throw new Error('番种分项之和必须等于 totalFan');
  }

  const expected: [number, number, number, number] = [0, 0, 0, 0];
  if (winner.winType === 'self_draw') {
    if (winner.fromSeat !== null) {
      throw new Error('自摸不应有放炮者');
    }
    const payment = 8 + winner.totalFan;
    for (const seat of SEAT_INDICES) {
      expected[seat] = seat === winner.seat ? 3 * payment : -payment;
    }
  } else {
    if (winner.fromSeat === null || winner.fromSeat === winner.seat) {
      throw new Error('点和/抢杠和必须有合法放炮者');
    }
    expected[winner.seat] = 24 + winner.totalFan;
    expected[winner.fromSeat] = -(8 + winner.totalFan);
    for (const seat of SEAT_INDICES) {
      if (seat !== winner.seat && seat !== winner.fromSeat) {
        expected[seat] = -8;
      }
    }
  }
  const sameChanges = (a: readonly number[], b: readonly number[]): boolean =>
    a.length === b.length && a.every((value, index) => value === b[index]);
  if (
    !sameChanges(settlement.scoreChanges, expected) ||
    !sameChanges(winner.scoreChanges, expected)
  ) {
    throw new Error('结算分数变化不符合 MCR 支付公式');
  }
}

/**
 * 校验 GameState 的基本不变量：144 张牌守恒（34 种每种 4 张 + 8 张花牌）、
 * 阶段与事件字段一致、手牌张数符合公式、结算与分数守恒。测试与模拟中调用。
 */
export function assertValidGameState(state: GameState): void {
  if (!isValidRuleConfig(state.config)) {
    throw new Error('规则配置不合法');
  }
  if (state.roundWind !== 'east') {
    throw new Error('P1 的圈风必须为 east');
  }
  if (!isSeatIndex(state.currentSeat) || !isSeatIndex(state.dealerSeat)) {
    throw new Error('座位索引不合法');
  }
  if (
    state.scores.length !== 4 ||
    state.scores.some((value) => !Number.isInteger(value)) ||
    state.scores.reduce((sum, value) => sum + value, 0) !== 0
  ) {
    throw new Error('分数必须为 4 个整数且总和为 0');
  }
  for (const seat of SEAT_INDICES) {
    const hasDrawn = state.drawnTiles[seat] !== null;
    if (hasDrawn !== (state.drawSources[seat] !== null)) {
      throw new Error(`座位 ${seat} 的摸牌与摸牌来源状态不一致`);
    }
  }
  for (const discard of state.discards) {
    if (typeof discard.fromLastTileDraw !== 'boolean') {
      throw new Error('弃牌缺少 fromLastTileDraw 字段');
    }
  }

  const counts = new Array<number>(TILE_COUNT).fill(0);
  const seenFlowers = new Set<FlowerTile>();
  let total = 0;

  const collect = (tiles: readonly Tile[], context: string): void => {
    for (const tile of tiles) {
      addTileToCounts(counts, tile, context);
      total += 1;
    }
  };
  const collectFlower = (tile: FlowerTile, context: string): void => {
    if (!isFlowerTile(tile)) {
      throw new Error(`${context} 出现未知花牌：${String(tile)}`);
    }
    if (seenFlowers.has(tile)) {
      throw new Error(`${context} 花牌 ${tile} 重复`);
    }
    seenFlowers.add(tile);
    total += 1;
  };
  const collectWall = (tiles: readonly WallTile[], context: string): void => {
    for (const tile of tiles) {
      if (isFlowerTile(tile)) {
        collectFlower(tile, context);
      } else {
        addTileToCounts(counts, tile, context);
        total += 1;
      }
    }
  };

  collectWall(state.wall, '牌墙');
  for (const seat of SEAT_INDICES) {
    collect(state.hands[seat], `座位 ${seat} 手牌`);
    for (const flower of state.flowers[seat]) {
      collectFlower(flower, `座位 ${seat} 花牌`);
    }
    const drawn = state.drawnTiles[seat];
    if (drawn !== null) {
      addTileToCounts(counts, drawn, `座位 ${seat} 摸牌`);
      total += 1;
    }
    if (state.melds[seat].length > 4) {
      throw new Error(`座位 ${seat} 的副露超过 4 组`);
    }
    for (const meld of state.melds[seat]) {
      if (meld.kind === 'chi' && meld.tiles.length !== 3) {
        throw new Error(`座位 ${seat} 的吃副露张数不合法`);
      }
      if (meld.kind === 'peng' && meld.tiles.length !== 3) {
        throw new Error(`座位 ${seat} 的碰副露张数不合法`);
      }
      if (meld.kind === 'gang' && meld.tiles.length !== 4) {
        throw new Error(`座位 ${seat} 的杠副露张数不合法`);
      }
      collect(meld.tiles, `座位 ${seat} 副露`);
    }
  }
  collect(
    state.discards.map((discard) => discard.tile),
    '弃牌区',
  );

  const pending = state.pendingClaims;
  if (pending?.kind === 'robbing_kong') {
    addTileToCounts(counts, pending.tile, '抢杠待定牌');
    total += 1;
  }

  if (total !== 144) {
    throw new Error(`牌张总数必须为 144，实际为 ${total}`);
  }
  if (seenFlowers.size !== FLOWER_COUNT) {
    throw new Error(`花牌数量必须为 ${FLOWER_COUNT} 张，实际为 ${seenFlowers.size} 张`);
  }

  if (state.phase === 'ended') {
    if (state.end === null) {
      throw new Error('结束阶段缺少 end');
    }
    if (state.pendingClaims !== null) {
      throw new Error('结束阶段不应存在待处理响应');
    }
    if (state.settlement === null) {
      throw new Error('结束阶段缺少 settlement');
    }
    validateSettlement(state, state.settlement);
    return;
  }

  if (state.settlement !== null) {
    throw new Error('未结束的牌局不应存在 settlement');
  }
  if (state.end !== null) {
    throw new Error('未结束的牌局不应存在 end');
  }
  if (state.phase === 'claim') {
    if (state.pendingClaims === null) {
      throw new Error('响应阶段缺少 pendingClaims');
    }
    if (state.pendingClaims.eligibleSeats.length === 0) {
      throw new Error('响应阶段至少需要一个有资格的座位');
    }
  } else if (state.pendingClaims !== null) {
    throw new Error('出牌阶段不应存在待处理响应');
  }

  for (const seat of SEAT_INDICES) {
    const meldCount = state.melds[seat].length;
    const handCount = state.hands[seat].length;
    const hasDrawn = state.drawnTiles[seat] !== null;

    if (state.phase === 'claim') {
      if (handCount !== 13 - 3 * meldCount || hasDrawn) {
        throw new Error(
          `响应阶段座位 ${seat} 手牌张数不合法：手牌 ${handCount} 张，副露 ${meldCount} 个`,
        );
      }
      continue;
    }

    if (seat === state.currentSeat) {
      const expected = hasDrawn ? 13 - 3 * meldCount : 14 - 3 * meldCount;
      if (handCount !== expected) {
        throw new Error(
          `出牌阶段当前座位 ${seat} 手牌张数不合法：手牌 ${handCount} 张，副露 ${meldCount} 个`,
        );
      }
    } else if (handCount !== 13 - 3 * meldCount || hasDrawn) {
      throw new Error(
        `出牌阶段座位 ${seat} 手牌张数不合法：手牌 ${handCount} 张，副露 ${meldCount} 个`,
      );
    }
  }
}
