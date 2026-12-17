import { describe, expect, it } from 'vitest';
import { createTileSet, FLOWER_TILES, shuffleTiles, TILE_KINDS } from '../src/index';

describe('牌组与洗牌', () => {
  it('标准牌组为 144 张：每种普通牌 4 张、8 张花牌各 1 张', () => {
    const set = createTileSet();
    expect(set).toHaveLength(144);
    expect(TILE_KINDS).toHaveLength(34);
    expect(FLOWER_TILES).toHaveLength(8);
    for (const tile of TILE_KINDS) {
      expect(
        set.filter((item) => item === tile),
        `${tile} 应恰好有 4 张`,
      ).toHaveLength(4);
    }
    for (const flower of FLOWER_TILES) {
      expect(
        set.filter((item) => item === flower),
        `花牌 ${flower} 应恰好有 1 张`,
      ).toHaveLength(1);
    }
  });

  it('相同种子洗牌结果完全一致且不修改输入', () => {
    const source = createTileSet();
    const before = [...source];
    const first = shuffleTiles(source, 20261216);
    const second = shuffleTiles(source, 20261216);

    expect(first.tiles).toEqual(second.tiles);
    expect(first.rngState).toBe(second.rngState);
    expect(source).toEqual(before);
    expect(first.tiles).toHaveLength(144);
  });

  it('不同种子产生不同的牌墙排列', () => {
    const source = createTileSet();
    const first = shuffleTiles(source, 1);
    const second = shuffleTiles(source, 2);

    expect(first.tiles).not.toEqual(second.tiles);
  });

  it('洗牌后保持普通牌 4 张、每种花牌 1 张', () => {
    const { tiles } = shuffleTiles(createTileSet(), 99);
    for (const tile of TILE_KINDS) {
      expect(
        tiles.filter((item) => item === tile),
        `${tile} 数量应保持 4 张`,
      ).toHaveLength(4);
    }
    for (const flower of FLOWER_TILES) {
      expect(
        tiles.filter((item) => item === flower),
        `${flower} 数量应保持 1 张`,
      ).toHaveLength(1);
    }
  });
});
