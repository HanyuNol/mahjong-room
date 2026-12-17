import { describe, expect, it } from 'vitest';
import { tileToIndex } from '@mahjong/core';
import { buildRemainingCounts } from '../src/evaluate';
import { makeView } from './testUtils';

describe('AI 公开可见张数统计', () => {
  it('应计入自己手牌/摸牌、公开副露与弃牌，忽略他人暗杠牌种', () => {
    const view = makeView({
      hand: 'm1 m2 m3',
      drawnTile: 'm4',
      melds: {
        0: [
          { kind: 'peng', tiles: ['m5', 'm5', 'm5'], fromSeat: 1 },
          { kind: 'gang', gangKind: 'concealed', tiles: ['p9', 'p9', 'p9', 'p9'], fromSeat: null },
        ],
        1: [{ kind: 'gang', gangKind: 'exposed', tiles: ['p5', 'p5', 'p5', 'p5'], fromSeat: 0 }],
        2: [{ kind: 'gang', gangKind: 'concealed', tiles: null, fromSeat: null }],
      },
      discards: [{ tile: 'm1', seat: 1, turn: 1, fromLastTileDraw: false }],
    });

    const remaining = buildRemainingCounts(view);
    expect(remaining[tileToIndex('m1')], '自己手牌与弃牌应各占 1 张').toBe(2);
    expect(remaining[tileToIndex('m4')], '摸牌应计入已见').toBe(3);
    expect(remaining[tileToIndex('m5')], '自己的碰副露应计入 3 张').toBe(1);
    expect(remaining[tileToIndex('p9')], '自己的暗杠对本人可见').toBe(0);
    expect(remaining[tileToIndex('p5')], '对手明杠牌种应公开并计入').toBe(0);
    expect(remaining[tileToIndex('z5')], '对手暗杠牌种不可见，不应扣减').toBe(4);
  });
});
