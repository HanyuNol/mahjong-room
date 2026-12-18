import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_CONFIG,
  createRuleConfig,
  MCR_FAN_TABLE,
  type Action,
  type MeldView,
  type PlayerView,
  type Tile,
} from '@mahjong/core';
import { analyzeHandAdvice } from '../src/advice';

function makeView(
  overrides: Partial<PlayerView> & { hand: Tile[]; legalActions?: Action[] },
): PlayerView {
  const { hand, legalActions, ...rest } = overrides;
  const flowers: PlayerView['flowers'] = [[], [], [], []];
  const melds: PlayerView['melds'] = [[], [], [], []];
  return {
    seat: 0,
    dealerSeat: 0,
    roundWind: 'east',
    seatWind: 'east',
    hand,
    drawnTile: null,
    flowers,
    melds,
    discards: [],
    wallRemaining: 80,
    scores: [0, 0, 0, 0],
    currentSeat: 0,
    phase: 'discard',
    legalActions: legalActions ?? [],
    end: null,
    settlement: null,
    revealedHands: null,
    ...rest,
  };
}

const WINNING_HAND_13: Tile[] = [
  'm1',
  'm1',
  'm1',
  'm2',
  'm3',
  'm4',
  'm5',
  'm6',
  'm7',
  'm7',
  'm8',
  'm9',
  'm9',
];

function discardActionsFor(hand: Tile[], drawn: Tile | null = null): Action[] {
  return [...new Set([...hand, ...(drawn === null ? [] : [drawn])])].map((tile) => ({
    type: 'discard',
    tile,
  }));
}

describe('手牌助手分析 analyzeHandAdvice（FR-16）', () => {
  it('可胡提示：自摸/点和、番数与门槛，并保持番型表计数 82', () => {
    const selfDrawView = makeView({
      hand: WINNING_HAND_13,
      drawnTile: 'm9',
      legalActions: [{ type: 'selfHu' }, ...discardActionsFor(WINNING_HAND_13, 'm9')],
    });
    const selfAdvice = analyzeHandAdvice(selfDrawView, DEFAULT_RULE_CONFIG);
    expect(selfAdvice.canWinNow).toBe(true);
    expect(selfAdvice.winNowType).toBe('self_draw');
    expect(selfAdvice.winNowFan).not.toBeNull();
    expect(selfAdvice.winNowFan!).toBeGreaterThanOrEqual(8);
    expect(selfAdvice.tenpai).toBe(true);
    expect(selfAdvice.currentShanten).toBe(-1);
    expect(selfAdvice.minFan).toBe(8);
    expect(selfAdvice.fanTableTotal).toBe(82);
    expect(selfAdvice.fanTableCounts.reduce((sum, group) => sum + group.count, 0)).toBe(
      MCR_FAN_TABLE.length,
    );
    expect(selfAdvice.fanTableCounts.find((group) => group.fan === 88)?.count).toBe(7);
    expect(selfAdvice.flowerCount).toBe(0);
    expect(selfAdvice.flowerFan).toBe(0);

    const discardView = makeView({
      hand: WINNING_HAND_13,
      phase: 'claim',
      currentSeat: 1,
      discards: [{ tile: 'm9', seat: 1, turn: 1, fromLastTileDraw: false }],
      legalActions: [{ type: 'claim', claim: { kind: 'hu' } }],
    });
    const discardAdvice = analyzeHandAdvice(discardView, DEFAULT_RULE_CONFIG);
    expect(discardAdvice.canWinNow).toBe(true);
    expect(discardAdvice.winNowType).toBe('discard');
    expect(discardAdvice.winNowFan).not.toBeNull();
    expect(discardAdvice.waits.map((wait) => wait.tile)).toContain('m9');
  });

  it('听牌：列出听牌张、剩余可见张数与预计番数；花牌计入番数', () => {
    const view = makeView({
      hand: WINNING_HAND_13,
      flowers: [['f1', 'f2'], [], [], []],
      phase: 'claim',
      currentSeat: 1,
      discards: [{ tile: 'm9', seat: 1, turn: 1, fromLastTileDraw: false }],
    });
    const advice = analyzeHandAdvice(view, DEFAULT_RULE_CONFIG);
    expect(advice.canWinNow).toBe(false);
    expect(advice.tenpai).toBe(true);
    expect(advice.currentShanten).toBe(0);
    expect(advice.waits.length).toBeGreaterThan(0);
    const m9Wait = advice.waits.find((wait) => wait.tile === 'm9');
    expect(m9Wait).toBeDefined();
    expect(m9Wait!.remaining).toBe(1);
    expect(m9Wait!.fan).toBeGreaterThanOrEqual(8);
    expect(m9Wait!.meetsMinFan).toBe(true);
    expect(m9Wait!.fanItems.some((item) => item.name === '花牌' && item.fan === 2)).toBe(true);
    expect(advice.flowerCount).toBe(2);
    expect(advice.flowerFan).toBe(2);
  });

  it('推荐出牌按向听最小、进张最大排序，并保留推荐与备选', () => {
    const hand: Tile[] = [
      'm1',
      'm2',
      'm3',
      'm4',
      'm5',
      'm6',
      'm7',
      'm8',
      'm9',
      'p1',
      'p2',
      'p3',
      'p5',
    ];
    const drawn: Tile = 'z1';
    const view = makeView({
      hand,
      drawnTile: drawn,
      legalActions: discardActionsFor(hand, drawn),
    });
    const advice = analyzeHandAdvice(view, DEFAULT_RULE_CONFIG);
    expect(advice.recommendedDiscard).not.toBeNull();
    const all = advice.discardOptions;
    expect(all.length).toBe(new Set([...hand, drawn]).size);
    const minShanten = Math.min(...all.map((option) => option.shanten));
    expect(all[0]!.shanten).toBe(minShanten);
    const bestUkeire = Math.max(
      ...all.filter((option) => option.shanten === minShanten).map((option) => option.ukeire),
    );
    expect(all[0]!.shanten).toBe(minShanten);
    expect(all[0]!.ukeire).toBe(bestUkeire);
    for (let i = 1; i < all.length; i += 1) {
      const prev = all[i - 1]!;
      const curr = all[i]!;
      expect(
        prev.shanten < curr.shanten ||
          (prev.shanten === curr.shanten && prev.ukeire >= curr.ukeire),
      ).toBe(true);
    }
    expect(advice.tenpai).toBe(advice.recommendedDiscard!.waits.length > 0);
  });

  it('低番听牌在 8 番门槛下标记未达，在休闲 4 番/无门槛下门槛判断随规则变化', () => {
    const lowMeld: MeldView[] = [
      { kind: 'chi', tiles: ['m1', 'm2', 'm3'], claimedTile: 'm3', fromSeat: 1 },
      { kind: 'chi', tiles: ['p1', 'p2', 'p3'], claimedTile: 'p3', fromSeat: 2 },
      { kind: 'chi', tiles: ['s7', 's8', 's9'], claimedTile: 's9', fromSeat: 3 },
    ];
    const view = makeView({
      hand: ['s4', 's5', 's6', 'z1'],
      melds: [lowMeld, [], [], []],
      flowers: [['f1'], [], [], []],
      phase: 'claim',
      currentSeat: 1,
      legalActions: [],
    });
    const standard = analyzeHandAdvice(view, DEFAULT_RULE_CONFIG);
    expect(standard.tenpai).toBe(true);
    expect(standard.waits.length).toBeGreaterThan(0);
    const standardWait = standard.waits.find((wait) => wait.tile === 'z1');
    expect(standardWait).toBeDefined();
    expect(standardWait!.remaining).toBe(3);
    expect(standardWait!.fan).toBeGreaterThanOrEqual(1);
    expect(standardWait!.fan).toBeLessThan(8);
    expect(standardWait!.meetsMinFan).toBe(false);

    const casual = analyzeHandAdvice(view, createRuleConfig('casual', { allowRobbingKong: true }));
    const casualWait = casual.waits.find((wait) => wait.tile === 'z1');
    expect(casualWait!.meetsMinFan).toBe(true);
    expect(casual.minFan).toBe(4);

    const free = analyzeHandAdvice(view, createRuleConfig('open', { allowRobbingKong: true }));
    expect(free.minFan).toBe(0);
    expect(free.waits.find((wait) => wait.tile === 'z1')!.meetsMinFan).toBe(true);
  });

  it('吃/碰后无摸牌（full shape）也能给出推荐；未听牌显示向听与进张', () => {
    const view = makeView({
      hand: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'p1', 'p2'],
      melds: [[{ kind: 'peng', tiles: ['p5', 'p5', 'p5'], fromSeat: 2 }], [], [], []],
      legalActions: discardActionsFor([
        'm1',
        'm2',
        'm3',
        'm4',
        'm5',
        'm6',
        'm7',
        'm8',
        'm9',
        'p1',
        'p2',
      ]),
    });
    const advice = analyzeHandAdvice(view, DEFAULT_RULE_CONFIG);
    expect(advice.recommendedDiscard).not.toBeNull();
    expect(advice.discardOptions.length).toBeGreaterThan(0);
    expect(Number.isInteger(advice.currentShanten)).toBe(true);
    expect(advice.currentShanten).toBeGreaterThanOrEqual(0);
    expect(advice.ukeire).toBeGreaterThanOrEqual(0);
    expect(advice.flowerCount).toBe(0);
    expect(advice.canWinNow).toBe(false);
  });
});
