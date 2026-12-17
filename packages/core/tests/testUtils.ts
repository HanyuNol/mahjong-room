import {
  createTileSet,
  FLOWER_TILES,
  nextSeat,
  sortTiles,
  TILE_KINDS,
  type Discard,
  type DrawSource,
  type FlowerTile,
  type GameState,
  type HandEnd,
  type Meld,
  type PendingClaims,
  type Phase,
  type SeatIndex,
  type SettlementResult,
  type Tile,
  type WallTile,
} from '../src/index';

/** 用空格分隔的牌码字符串转成牌数组，便于测试用例书写。 */
export function tiles(input: string): Tile[] {
  return input.trim().split(/\s+/).filter(Boolean) as Tile[];
}

export function pengMeld(tile: Tile, fromSeat: SeatIndex = 1): Meld {
  return { kind: 'peng', tiles: [tile, tile, tile], fromSeat };
}

export function chiMeld(tiles3: [Tile, Tile, Tile], claimedTile: Tile, fromSeat: SeatIndex): Meld {
  return { kind: 'chi', tiles: tiles3, claimedTile, fromSeat };
}

export function gangMeld(
  tile: Tile,
  gangKind: 'exposed' | 'added' | 'concealed',
  fromSeat: SeatIndex | null,
): Meld {
  return { kind: 'gang', gangKind, tiles: [tile, tile, tile, tile], fromSeat };
}

export const DEAD_HAND_INPUT = 'm4 m7 p4 p7 s4 s7 z1 z2 z3 z4 z5 z6 z7';
export const DEAD_HAND_B_INPUT = 'm1 m4 m7 p4 p7 s4 s7 z2 z3 z4 z5 z6 z7';

export interface TestStateOptions {
  hands?: Partial<Record<SeatIndex, Tile[]>>;
  drawn?: Partial<Record<SeatIndex, Tile | null>>;
  melds?: Partial<Record<SeatIndex, Meld[]>>;
  flowers?: Partial<Record<SeatIndex, FlowerTile[]>>;
  /** 指定牌墙前端的牌序列（先被摸到）；其余牌自动从牌池补齐。 */
  wall?: WallTile[];
  /** 为 true 时牌墙只包含 wall 中的牌（用于牌墙耗尽测试，不保证总数 144）。 */
  exactWall?: boolean;
  discards?: Discard[];
  pendingClaims?: PendingClaims | null;
  currentSeat?: SeatIndex;
  phase?: Phase;
  end?: HandEnd | null;
  settlement?: SettlementResult | null;
  drawSources?: Partial<Record<SeatIndex, DrawSource | null>>;
  dealerSeat?: SeatIndex;
}

/**
 * 构造一个可控的测试状态：
 * 未提供手牌的座位用剩余牌池自动补到 13 - 3 * 副露数 张，其余牌放进牌墙，保证 144 张守恒。
 * 未显式指定的花牌放在牌墙中段，避免无花牌意图的短局用例在摸牌头/补牌尾碰到花牌。
 */
export function createTestState(options: TestStateOptions = {}): GameState {
  const melds: [Meld[], Meld[], Meld[], Meld[]] = [[], [], [], []];
  for (const seat of [0, 1, 2, 3] as const) {
    melds[seat] = (options.melds?.[seat] ?? []).map((meld) => ({ ...meld }));
  }

  const pool = new Map<WallTile, number>();
  for (const tile of createTileSet()) {
    pool.set(tile, (pool.get(tile) ?? 0) + 1);
  }
  function consume(tile: WallTile): void {
    const remaining = pool.get(tile) ?? 0;
    if (remaining <= 0) {
      throw new Error(`测试状态使用了超过上限的牌：${tile}`);
    }
    pool.set(tile, remaining - 1);
  }

  const hands: [Tile[], Tile[], Tile[], Tile[]] = [[], [], [], []];
  for (const seat of [0, 1, 2, 3] as const) {
    if (options.hands?.[seat] !== undefined) {
      hands[seat] = sortTiles(options.hands[seat]);
      for (const tile of hands[seat]) consume(tile);
    }
  }

  const drawnTiles: [Tile | null, Tile | null, Tile | null, Tile | null] = [null, null, null, null];
  const drawSources: [DrawSource | null, DrawSource | null, DrawSource | null, DrawSource | null] =
    [null, null, null, null];
  for (const seat of [0, 1, 2, 3] as const) {
    const tile = options.drawn?.[seat];
    if (tile !== undefined && tile !== null) {
      drawnTiles[seat] = tile;
      drawSources[seat] = options.drawSources?.[seat] ?? 'wall';
      consume(tile);
    } else if (options.drawSources?.[seat] !== undefined) {
      drawSources[seat] = options.drawSources[seat] ?? null;
    }
  }

  for (const seat of [0, 1, 2, 3] as const) {
    for (const meld of melds[seat]) {
      for (const tile of meld.tiles) consume(tile);
    }
  }

  const flowers: [FlowerTile[], FlowerTile[], FlowerTile[], FlowerTile[]] = [[], [], [], []];
  for (const seat of [0, 1, 2, 3] as const) {
    for (const flower of options.flowers?.[seat] ?? []) {
      consume(flower);
      flowers[seat].push(flower);
    }
    flowers[seat].sort((a, b) => FLOWER_TILES.indexOf(a) - FLOWER_TILES.indexOf(b));
  }

  const discards: Discard[] = (options.discards ?? []).map((discard) => ({ ...discard }));
  for (const discard of discards) consume(discard.tile);

  const pendingClaims = options.pendingClaims
    ? {
        ...options.pendingClaims,
        eligibleSeats: [...options.pendingClaims.eligibleSeats] as SeatIndex[],
        responses: [...options.pendingClaims.responses] as PendingClaims['responses'],
      }
    : null;
  if (pendingClaims?.kind === 'robbing_kong') {
    consume(pendingClaims.tile);
  }

  // 先把显式牌墙从牌池扣除，保证指定的摸牌顺序在前。
  const wallPrefix = [...(options.wall ?? [])];
  for (const tile of wallPrefix) consume(tile);

  // 未指定手牌的座位自动补到合法张数（13 - 3 * 副露数）。
  for (const seat of [0, 1, 2, 3] as const) {
    if (options.hands?.[seat] !== undefined) continue;
    const target = 13 - 3 * melds[seat].length;
    const filler: Tile[] = [];
    for (let need = target; need > 0;) {
      let picked: Tile | undefined;
      for (const tile of TILE_KINDS) {
        if ((pool.get(tile) ?? 0) > 0) {
          picked = tile;
          break;
        }
      }
      if (picked === undefined) {
        throw new Error('牌池不足以补齐测试手牌');
      }
      consume(picked);
      filler.push(picked);
      need -= 1;
    }
    hands[seat] = sortTiles(filler);
  }

  let wall: WallTile[] = wallPrefix;
  if (!options.exactWall) {
    const restNormals: Tile[] = [];
    for (const tile of TILE_KINDS) {
      let count = pool.get(tile) ?? 0;
      while (count > 0) {
        restNormals.push(tile);
        count -= 1;
      }
    }
    const restFlowers: FlowerTile[] = [];
    for (const flower of FLOWER_TILES) {
      if ((pool.get(flower) ?? 0) > 0) {
        restFlowers.push(flower);
      }
    }
    const middle = Math.floor(restNormals.length / 2);
    wall = [
      ...wallPrefix,
      ...restNormals.slice(0, middle),
      ...restFlowers,
      ...restNormals.slice(middle),
    ];
  }

  const phase = options.phase ?? 'discard';
  const dealerSeat = options.dealerSeat ?? 0;
  const end = options.end ?? null;
  let settlement: SettlementResult | null = null;
  if (phase === 'ended') {
    if (options.settlement !== undefined && options.settlement !== null) {
      settlement = options.settlement;
    } else if (end?.type === 'draw') {
      settlement = {
        type: 'draw',
        winner: null,
        scoreChanges: [0, 0, 0, 0],
        nextDealerSeat: nextSeat(dealerSeat),
      };
    }
  }

  const state: GameState = {
    config: {
      minFan: 8,
      allowMultipleWinners: false,
      allowRobbingKong: true,
    },
    seed: 1,
    rngState: 1,
    dealerSeat,
    roundWind: 'east',
    currentSeat: options.currentSeat ?? 0,
    phase,
    wall,
    hands,
    flowers,
    drawnTiles,
    drawSources,
    melds,
    discards,
    scores: [0, 0, 0, 0],
    pendingClaims,
    end,
    settlement,
    actionSeq: 0,
  };
  return state;
}

export function jsonClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
