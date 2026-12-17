import { describe, expect, it } from 'vitest';
import {
  calculateShanten,
  calculateShantenForHand,
  findWinningTiles,
  getWinPatterns,
} from '../src/index';
import { gangMeld, pengMeld, tiles } from './testUtils';

describe('和牌牌型判定', () => {
  it('四面子一将的标准型和牌应被识别', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1');
    const result = getWinPatterns(hand, []);

    expect(result.standard, '标准型应成立').toBe(true);
    expect(result.any, '应命中至少一种和牌结构').toBe(true);
  });

  it('带副露的标准型按剩余面子数判定', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s1');
    const result = getWinPatterns(hand, [pengMeld('z1', 2)]);

    expect(result.standard, '一个碰副露时剩余三面子一将应成立').toBe(true);
  });

  it('差一张组成将牌时不算和牌', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z2');
    const result = getWinPatterns(hand, []);

    expect(result.any, '无将牌不应判为和牌').toBe(false);
  });

  it('七对和牌应被识别且普通七对没有四张标记', () => {
    const hand = tiles('z1 z1 z2 z2 z3 z3 z4 z4 z5 z5 z6 z6 z7 z7');
    const result = getWinPatterns(hand, []);

    expect(result.sevenPairs, '应识别为七对').not.toBeNull();
    expect(result.sevenPairs?.hasQuad).toBe(false);
    expect(result.standard, '全字牌对子不应误判为标准型').toBe(false);
  });

  it('含四张相同牌的七对判定为豪华七对结构', () => {
    const hand = tiles('m1 m1 m1 m1 p1 p1 p2 p2 p3 p3 s1 s1 s2 s2');
    const result = getWinPatterns(hand, []);

    expect(result.sevenPairs, '应识别为七对').not.toBeNull();
    expect(result.sevenPairs?.hasQuad, '四张相同牌应标记为豪华七对结构').toBe(true);
  });

  it('十三幺和牌应被识别', () => {
    const hand = tiles('m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z6 z7 m1');
    const result = getWinPatterns(hand, []);

    expect(result.thirteenOrphans, '应识别为十三幺').toBe(true);
    expect(result.any).toBe(true);
  });

  it('十三幺缺一种牌时不算和牌', () => {
    const hand = tiles('m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z6 z1 z1');
    const result = getWinPatterns(hand, []);

    expect(result.thirteenOrphans, '缺少 z7 不应判为十三幺').toBe(false);
    expect(result.any, '牌数/结构不满足任何和牌型').toBe(false);
  });

  it('牌数不足 14 张时不判和牌', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1');
    const result = getWinPatterns(hand, []);

    expect(result.any, '13 张牌不应判为和牌').toBe(false);
  });

  it('同一种牌超过 4 张的非法牌组不判和牌', () => {
    const hand = tiles('m1 m1 m1 m1 m1 m2 m3 p1 p2 p3 s1 s2 s3 z1');
    const result = getWinPatterns(hand, []);

    expect(result.any, '五张 m1 违反每种牌最多 4 张，不应判和牌').toBe(false);
  });
});

describe('向听数与听牌张', () => {
  it('四面子加单张的 13 张牌为听牌且只等该单张', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1');

    expect(calculateShanten(hand, 0)).toBe(0);
    expect(findWinningTiles(hand, [])).toEqual(['z1']);
  });

  it('三面子加一对将加两个散张的牌为一向听', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s5 z1 z1');

    expect(calculateShanten(hand, 0)).toBe(1);
  });

  it('两面子加一对将加一搭子与三张散张的牌为二向听', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p1 s1 s2 z1 z2 z3');

    expect(calculateShanten(hand, 0)).toBe(2);
  });

  it('六对加单张为七对听牌且听该单张', () => {
    const hand = tiles('m1 m1 m2 m2 m3 m3 p1 p1 p2 p2 p3 p3 s1');

    expect(calculateShanten(hand, 0)).toBe(0);
    expect(findWinningTiles(hand, [])).toContain('s1');
  });

  it('含四张相同牌的六对加单张仍为七对听牌', () => {
    const hand = tiles('m1 m1 m1 m1 p1 p1 p2 p2 p3 p3 s1 s1 s2');

    expect(calculateShanten(hand, 0)).toBe(0);
    expect(findWinningTiles(hand, [])).toContain('s2');
  });

  it('十三幺十三种各一张为听牌且十三种牌都是听牌张', () => {
    const hand = tiles('m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z6 z7');
    const waits = findWinningTiles(hand, []);

    expect(calculateShanten(hand, 0)).toBe(0);
    expect(waits).toHaveLength(13);
    expect(waits).toContain('m1');
    expect(waits).toContain('z7');
  });

  it('十三幺缺一种且有一对将时为一向听', () => {
    const hand = tiles('m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z1 m2');

    expect(calculateShanten(hand, 0)).toBe(1);
  });

  it('带一个副露的十张牌按剩余面子计算向听与听牌', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p1 s1 s2');
    const melds = [pengMeld('z1', 2)];

    expect(calculateShanten(hand, 1)).toBe(0);
    expect(findWinningTiles(hand, melds)).toEqual(['s3']);
  });

  it('副露中的四张杠牌计入已用牌张，不能听已用满四张的牌', () => {
    const hand = tiles('m2 m3 m4 m5 m6 p1 p2 p3 s1 s1');
    const melds = [gangMeld('m1', 'exposed', 2)];
    const waits = findWinningTiles(hand, melds);

    expect(calculateShanten(hand, 1)).toBe(0);
    expect(waits).not.toContain('m1');
    expect(waits).toContain('m4');
  });
});

describe('含摸牌的 14 张向听（calculateShantenForHand）', () => {
  it('14 张标准和牌结构返回 -1，而 calculateShanten 仍拒绝 14 张', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1 z1');

    expect(calculateShantenForHand(hand, 0)).toBe(-1);
    expect(() => calculateShanten(hand, 0)).toThrow(RangeError);
  });

  it('听牌手牌摸到非和牌张保持 0 向听，摸到和牌张变为 -1', () => {
    const tenpai = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1');

    expect(calculateShantenForHand([...tenpai, 'z1'], 0)).toBe(-1);
    expect(calculateShantenForHand([...tenpai, 'm9'], 0)).toBe(0);
  });

  it('一向听摸到有效牌降到 0 向听，摸到无效牌保持 1 向听', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s5 z1 z1');

    expect(calculateShantenForHand([...hand, 's4'], 0)).toBe(0);
    expect(calculateShantenForHand([...hand, 'm9'], 0)).toBe(1);
  });

  it('14 张七对与十三幺和牌结构返回 -1', () => {
    expect(calculateShantenForHand(tiles('z1 z1 z2 z2 z3 z3 z4 z4 z5 z5 z6 z6 z7 z7'), 0)).toBe(-1);
    expect(calculateShantenForHand(tiles('m1 m1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z6 z7'), 0)).toBe(-1);
  });

  it('14 张带副露形态按剩余面子数计算，非法张数抛 RangeError', () => {
    const hand = tiles('m1 m2 m3 m4 m5 m6 p1 p1 s1 s2 s3');

    expect(calculateShantenForHand(hand, 1)).toBe(-1);
    expect(() => calculateShantenForHand(hand, 2)).toThrow(RangeError);
  });
});

describe('国标特殊和牌结构（全不靠、七星不靠、组合龙）', () => {
  it('全不靠：九张组合龙序数牌加五张字牌互不相同', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 s3 s6 s9 z1 z2 z3 z4 z5');
    const result = getWinPatterns(hand, []);

    expect(result.allNotConnected, '应识别为全不靠').toEqual({ sevenStar: false });
    expect(result.any).toBe(true);
    expect(result.standard).toBe(false);
  });

  it('七星不靠：七张字牌加七张组合龙序数牌', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 s3 z1 z2 z3 z4 z5 z6 z7');
    const result = getWinPatterns(hand, []);

    expect(result.allNotConnected, '应识别为七星不靠').toEqual({ sevenStar: true });
    expect(result.any).toBe(true);
  });

  it('数牌分组错位的全不靠牌型不成立', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 s1 s6 s9 z1 z2 z3 z4 z5');
    const result = getWinPatterns(hand, []);

    expect(result.allNotConnected, '同花色混用不同分组不应成立').toBeNull();
    expect(result.any).toBe(false);
  });

  it('组合龙：九张组合龙序数牌加一副副露与一对将', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 s3 s6 s9 z3 z3');
    const result = getWinPatterns(hand, [pengMeld('z6', 1)]);

    expect(result.combinationDragon, '应识别为组合龙结构').toBe(true);
    expect(result.any).toBe(true);
  });

  it('组合龙无副露时由九张序数牌加一副面子与一对将组成', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 s3 s6 s9 z1 z1 z2 z2 z2');
    const result = getWinPatterns(hand, []);

    expect(result.combinationDragon).toBe(true);
    expect(result.any).toBe(true);
  });

  it('全不靠听牌张为剩余的字牌', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 s3 s6 s9 z1 z2 z3 z4');
    expect(findWinningTiles(hand, [])).toEqual(['z5', 'z6', 'z7']);
  });

  it('七星不靠听牌张为尚未出现的组合龙序数牌', () => {
    const hand = tiles('m1 m4 m7 p2 p5 p8 z1 z2 z3 z4 z5 z6 z7');
    expect(findWinningTiles(hand, [])).toEqual(['s3', 's6', 's9']);
  });
});
