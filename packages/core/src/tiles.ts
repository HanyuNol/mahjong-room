export type SuitedSuit = 'm' | 'p' | 's';
export type SuitedRank = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
export type SuitedTile = `${SuitedSuit}${SuitedRank}`;
export type HonorTile = 'z1' | 'z2' | 'z3' | 'z4' | 'z5' | 'z6' | 'z7';
export type Tile = SuitedTile | HonorTile;
/** 花牌：春、夏、秋、冬、梅、兰、竹、菊（每种 1 张，不进入手牌/副露/弃牌）。 */
export type FlowerTile = 'f1' | 'f2' | 'f3' | 'f4' | 'f5' | 'f6' | 'f7' | 'f8';
/** 牌墙中可能出现的牌：34 种普通牌或 8 张花牌。 */
export type WallTile = Tile | FlowerTile;

export type SeatIndex = 0 | 1 | 2 | 3;
export type Wind = 'east' | 'south' | 'west' | 'north';

function buildKinds(): Tile[] {
  const kinds: Tile[] = [];
  for (const suit of ['m', 'p', 's'] as const) {
    for (let rank = 1; rank <= 9; rank += 1) {
      kinds.push(`${suit}${rank}` as Tile);
    }
  }
  for (let index = 1; index <= 7; index += 1) {
    kinds.push(`z${index}` as Tile);
  }
  return kinds;
}

export const TILE_KINDS: readonly Tile[] = buildKinds();
export const TILE_COUNT = TILE_KINDS.length;
export const FLOWER_TILES: readonly FlowerTile[] = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8'];
export const FLOWER_COUNT = FLOWER_TILES.length;

const TILE_INDEX = new Map<Tile, number>(TILE_KINDS.map((tile, index) => [tile, index]));
const FLOWER_INDEX = new Map<FlowerTile, number>(FLOWER_TILES.map((tile, index) => [tile, index]));

export function isTile(value: string): value is Tile {
  return TILE_INDEX.has(value as Tile);
}

export function isFlowerTile(value: string): value is FlowerTile {
  return FLOWER_INDEX.has(value as FlowerTile);
}

export function isWallTile(value: string): value is WallTile {
  return isTile(value) || isFlowerTile(value);
}

export function tileToIndex(tile: Tile): number {
  const index = TILE_INDEX.get(tile);
  if (index === undefined) {
    throw new RangeError(`未知的牌码：${String(tile)}`);
  }
  return index;
}

export function indexToTile(index: number): Tile {
  const tile = TILE_KINDS[index];
  if (tile === undefined) {
    throw new RangeError(`牌码索引越界：${String(index)}`);
  }
  return tile;
}

export function isSuitedIndex(index: number): boolean {
  return index >= 0 && index < 27;
}

export function isSuitedTile(tile: Tile): tile is SuitedTile {
  return tile.startsWith('m') || tile.startsWith('p') || tile.startsWith('s');
}

/** 数牌返回 1..9；字牌返回 0。 */
export function tileRank(tile: Tile): number {
  return isSuitedTile(tile) ? Number(tile[1]) : 0;
}

/** 返回 34 种牌的张数统计；调用方保证牌码合法。 */
export function countTiles(tiles: readonly Tile[]): number[] {
  const counts = new Array<number>(TILE_COUNT).fill(0);
  for (const tile of tiles) {
    counts[tileToIndex(tile)]! += 1;
  }
  return counts;
}

/** 按牌码的固定顺序排序，返回新数组。 */
export function sortTiles(tiles: readonly Tile[]): Tile[] {
  return [...tiles].sort((a, b) => tileToIndex(a) - tileToIndex(b));
}

/** 生成标准 144 张牌：34 种普通牌各 4 张 + 8 张花牌各 1 张。 */
export function createTileSet(): WallTile[] {
  const tiles: WallTile[] = [];
  for (const tile of TILE_KINDS) {
    for (let copy = 0; copy < 4; copy += 1) {
      tiles.push(tile);
    }
  }
  tiles.push(...FLOWER_TILES);
  return tiles;
}

export function nextSeat(seat: SeatIndex): SeatIndex {
  return ((seat + 1) % 4) as SeatIndex;
}

export function seatDistance(from: SeatIndex, to: SeatIndex): number {
  return (to - from + 4) % 4;
}

export function seatWind(dealerSeat: SeatIndex, seat: SeatIndex): Wind {
  const winds: readonly Wind[] = ['east', 'south', 'west', 'north'];
  return winds[seatDistance(dealerSeat, seat)]!;
}
