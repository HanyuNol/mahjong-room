import {
  sortTiles,
  type Action,
  type Discard,
  type MeldView,
  type PlayerView,
  type SeatIndex,
  type Tile,
} from '@mahjong/core';

/** 用空格分隔的牌码字符串转成牌数组，便于测试用例书写。 */
export function tiles(input: string): Tile[] {
  return input.trim().split(/\s+/).filter(Boolean) as Tile[];
}

export function allDiscardActions(input: string | readonly Tile[]): Action[] {
  const list = typeof input === 'string' ? tiles(input) : [...input];
  return sortTiles([...new Set(list)]).map((tile) => ({ type: 'discard', tile }));
}

export function pengMeldView(tile: Tile, fromSeat: SeatIndex = 1): MeldView {
  return { kind: 'peng', tiles: [tile, tile, tile], fromSeat };
}

export interface MakeViewOptions {
  seat?: SeatIndex;
  hand: string | readonly Tile[];
  drawnTile?: Tile | null;
  melds?: Partial<Record<SeatIndex, MeldView[]>>;
  discards?: readonly Discard[];
  wallRemaining?: number;
  phase?: PlayerView['phase'];
  legalActions?: readonly Action[];
}

/** 构造只包含个人视图信息的测试输入（不依赖 GameState）。 */
export function makeView(options: MakeViewOptions): PlayerView {
  const seat = options.seat ?? 0;
  const rawHand = typeof options.hand === 'string' ? tiles(options.hand) : [...options.hand];
  const melds: [MeldView[], MeldView[], MeldView[], MeldView[]] = [[], [], [], []];
  for (const index of [0, 1, 2, 3] as const) {
    melds[index] = [...(options.melds?.[index] ?? [])];
  }
  const legalActions = [...(options.legalActions ?? [])];
  const phase =
    options.phase ?? (legalActions.some((action) => action.type === 'claim') ? 'claim' : 'discard');

  return {
    seat,
    dealerSeat: 0,
    roundWind: 'east',
    seatWind: 'east',
    hand: sortTiles(rawHand),
    drawnTile: options.drawnTile ?? null,
    flowers: [[], [], [], []],
    melds,
    discards: (options.discards ?? []).map((discard) => ({ ...discard })),
    wallRemaining: options.wallRemaining ?? 60,
    scores: [0, 0, 0, 0],
    currentSeat: seat,
    phase,
    legalActions,
    end: null,
    settlement: null,
    revealedHands: null,
  };
}

export function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
