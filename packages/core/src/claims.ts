import { getWinPatterns } from './hand';
import { evaluateWin, getVisibleTiles } from './scoring';
import {
  countTiles,
  indexToTile,
  isSuitedTile,
  nextSeat,
  seatDistance,
  seatWind as computeSeatWind,
  tileToIndex,
} from './tiles';
import type { Action, Claim, GameState, Meld, PendingClaims, SeatIndex, Tile } from './types';

export function canWinWithTile(hand: readonly Tile[], melds: readonly Meld[], tile: Tile): boolean {
  if (hand.length + 1 !== 14 - 3 * melds.length) {
    return false;
  }
  return getWinPatterns([...hand, tile], melds).any;
}

/** 列出用手里两张牌与弃牌组成顺子的所有组合。 */
export function getChiOptions(hand: readonly Tile[], tile: Tile): [Tile, Tile][] {
  if (!isSuitedTile(tile)) {
    return [];
  }
  const tileIndex = tileToIndex(tile);
  const rankIndex = tileIndex % 9;
  const counts = countTiles(hand);
  const candidatePairs: [number, number][] = [];

  if (rankIndex >= 2) {
    candidatePairs.push([tileIndex - 2, tileIndex - 1]);
  }
  if (rankIndex >= 1 && rankIndex <= 7) {
    candidatePairs.push([tileIndex - 1, tileIndex + 1]);
  }
  if (rankIndex <= 6) {
    candidatePairs.push([tileIndex + 1, tileIndex + 2]);
  }

  const options: [Tile, Tile][] = [];
  for (const [first, second] of candidatePairs) {
    if ((counts[first] ?? 0) > 0 && (counts[second] ?? 0) > 0) {
      options.push([indexToTile(first), indexToTile(second)]);
    }
  }
  return options;
}

function countInHand(hand: readonly Tile[], tile: Tile): number {
  let count = 0;
  for (const item of hand) {
    if (item === tile) count += 1;
  }
  return count;
}

function isLastTileDiscard(state: GameState, tile: Tile, fromSeat: SeatIndex): boolean {
  const last = state.discards[state.discards.length - 1];
  return Boolean(last && last.tile === tile && last.seat === fromSeat && last.fromLastTileDraw);
}

function canWinByDiscard(
  state: GameState,
  seat: SeatIndex,
  tile: Tile,
  fromSeat: SeatIndex,
): boolean {
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  if (!canWinWithTile(hand, melds, tile)) {
    return false;
  }
  const lastIndex = state.discards.length - 1;
  const visibleTiles = getVisibleTiles(state, lastIndex >= 0 ? lastIndex : null);
  const evaluation = evaluateWin({
    concealed: [...hand, tile],
    melds,
    winningTile: tile,
    winType: 'discard',
    fromSeat,
    roundWind: state.roundWind,
    seatWind: computeSeatWind(state.dealerSeat, seat),
    selfDrawAfterKong: false,
    isLastTileWin: isLastTileDiscard(state, tile, fromSeat),
    visibleTiles,
    flowers: state.flowers[seat],
    minFan: state.config.minFan,
  });
  return evaluation.meetsMinFan;
}

export function canWinByRobbing(
  state: GameState,
  seat: SeatIndex,
  tile: Tile,
  fromSeat: SeatIndex,
): boolean {
  const hand = state.hands[seat];
  const melds = state.melds[seat];
  if (!canWinWithTile(hand, melds, tile)) {
    return false;
  }
  const evaluation = evaluateWin({
    concealed: [...hand, tile],
    melds,
    winningTile: tile,
    winType: 'robbing_kong',
    fromSeat,
    roundWind: state.roundWind,
    seatWind: computeSeatWind(state.dealerSeat, seat),
    selfDrawAfterKong: false,
    isLastTileWin: false,
    visibleTiles: getVisibleTiles(state),
    flowers: state.flowers[seat],
    minFan: state.config.minFan,
  });
  return evaluation.meetsMinFan;
}

/** 对一张弃牌，列出某座位所有非“过”的合法响应（胡需满足 8 番起和）。 */
export function getDiscardClaims(
  state: GameState,
  seat: SeatIndex,
  tile: Tile,
  fromSeat: SeatIndex,
): Claim[] {
  const hand = state.hands[seat];
  const claims: Claim[] = [];

  if (canWinByDiscard(state, seat, tile, fromSeat)) {
    claims.push({ kind: 'hu' });
  }
  if (state.wall.length > 0 && countInHand(hand, tile) >= 3) {
    claims.push({ kind: 'gang' });
  }
  if (countInHand(hand, tile) >= 2) {
    claims.push({ kind: 'peng' });
  }
  if (seat === nextSeat(fromSeat)) {
    for (const tiles of getChiOptions(hand, tile)) {
      claims.push({ kind: 'chi', tiles });
    }
  }
  return claims;
}

/** 对一张被补杠的牌，列出某座位所有非“过”的合法响应（只有抢杠和，需满足 8 番起和）。 */
export function getRobbingClaims(
  state: GameState,
  seat: SeatIndex,
  tile: Tile,
  fromSeat: SeatIndex,
): Claim[] {
  return canWinByRobbing(state, seat, tile, fromSeat) ? [{ kind: 'hu' }] : [];
}

export function getEligibleSeatOrder(fromSeat: SeatIndex): SeatIndex[] {
  return [nextSeat(fromSeat), nextSeat(nextSeat(fromSeat)), nextSeat(nextSeat(nextSeat(fromSeat)))];
}

export function getClaimActionsForSeat(
  state: GameState,
  pending: PendingClaims,
  seat: SeatIndex,
): Action[] {
  const claims =
    pending.kind === 'discard'
      ? getDiscardClaims(state, seat, pending.tile, pending.fromSeat)
      : getRobbingClaims(state, seat, pending.tile, pending.fromSeat);
  return [
    ...claims.map((claim) => ({ type: 'claim', claim }) as Action),
    { type: 'claim', claim: { kind: 'pass' } },
  ];
}

const CLAIM_PRIORITY: Record<Claim['kind'], number> = {
  hu: 3,
  gang: 2,
  peng: 1,
  chi: 0,
  pass: -1,
};

/** 在一组已提交的响应中选出唯一胜出者（P1 截胡，取最高优先级、同级最近者）。 */
export function chooseWinningClaim(
  pending: PendingClaims,
): { seat: SeatIndex; claim: Claim } | null {
  let best: { seat: SeatIndex; claim: Claim; priority: number; distance: number } | null = null;
  for (const seat of pending.eligibleSeats) {
    const claim = pending.responses[seat];
    if (!claim || claim.kind === 'pass') {
      continue;
    }
    const priority = CLAIM_PRIORITY[claim.kind];
    const distance = seatDistance(pending.fromSeat, seat);
    if (
      best === null ||
      priority > best.priority ||
      (priority === best.priority && distance < best.distance)
    ) {
      best = { seat, claim, priority, distance };
    }
  }
  return best ? { seat: best.seat, claim: best.claim } : null;
}
