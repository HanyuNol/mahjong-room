import { describe, expect, it } from 'vitest';
import type { Action } from '@mahjong/core';
import { chooseAction, createSeededRng, type BotContext } from '../src/index';
import { allDiscardActions, jsonClone, makeView, pengMeldView } from './testUtils';

function context(seed = 1): BotContext {
  return { difficulty: 'normal', rng: createSeededRng(seed), deadlineMs: 300 };
}

function choose(view: ReturnType<typeof makeView>, legal: readonly Action[], seed = 1): Action {
  return chooseAction(view, legal, context(seed));
}

describe('normal 难度出牌决策', () => {
  it('同向听时应选择有效进张更多的牌（保留两面搭子、打孤立字牌）', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s5 s9 z1 z1',
      drawnTile: 'z5',
    });
    const legal = allDiscardActions([...view.hand, 'z5']);
    view.legalActions = legal;

    for (const seed of [1, 2, 7, 99]) {
      expect(choose(view, legal, seed), '进张最多的弃牌应为孤张 z5').toEqual({
        type: 'discard',
        tile: 'z5',
      });
    }
  });

  it('明显应打孤张保听牌，不应打出破坏听牌的牌', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
      drawnTile: 'z2',
    });
    const legal = allDiscardActions([...view.hand, 'z2']);
    view.legalActions = legal;
    const allowed = new Set(['z1', 'z2']);

    for (const seed of [1, 2, 3, 17, 88]) {
      const action = choose(view, legal, seed);
      expect(action.type).toBe('discard');
      if (action.type === 'discard') {
        expect(allowed.has(action.tile), '应打出孤张字牌以保持听牌').toBe(true);
      }
    }
  });

  it('同等向听与进张时应优先打出对手已弃的安全牌', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z5',
      drawnTile: 'z6',
      discards: [
        { tile: 'z5', seat: 0, turn: 3, fromLastTileDraw: false },
        { tile: 'z6', seat: 1, turn: 4, fromLastTileDraw: false },
      ],
    });
    const legal = allDiscardActions([...view.hand, 'z6']);
    view.legalActions = legal;

    for (const seed of [1, 5, 12, 64]) {
      expect(choose(view, legal, seed), '对手已打过的 z6 更安全且进张相同').toEqual({
        type: 'discard',
        tile: 'z6',
      });
    }
  });

  it('完全等价的候选按 seed 做确定性 tie-break，不同 seed 可出现不同合法结果', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z5',
      drawnTile: 'z6',
    });
    const legal = allDiscardActions([...view.hand, 'z6']);
    view.legalActions = legal;

    const chosen = new Set<string>();
    for (let seed = 1; seed <= 30; seed += 1) {
      const first = choose(view, legal, seed);
      const repeat = choose(view, legal, seed);
      expect(first, '相同 seed 重复决策应一致').toEqual(repeat);
      expect(first.type).toBe('discard');
      if (first.type === 'discard') {
        expect(['z5', 'z6']).toContain(first.tile);
        chosen.add(first.tile);
      }
    }
    expect(chosen.size, '不同 seed 应能覆盖等价候选').toBe(2);
  });

  it('七对听牌时应保留六对与单张，不拆对子', () => {
    const view = makeView({
      hand: 'm1 m1 m2 m2 m3 m3 p1 p1 p2 p2 p3 p3 s1',
      drawnTile: 's9',
    });
    const legal = allDiscardActions([...view.hand, 's9']);
    view.legalActions = legal;

    for (const seed of [1, 4, 9, 33]) {
      const action = choose(view, legal, seed);
      expect(action.type).toBe('discard');
      if (action.type === 'discard') {
        expect(['s1', 's9'], '应打掉多余单张以保持七对听牌').toContain(action.tile);
      }
    }
  });

  it('十三幺一向听时应打掉无用摸牌保留十三幺听牌', () => {
    const view = makeView({
      hand: 'm1 m9 p1 p9 s1 s9 z1 z2 z3 z4 z5 z5 z6',
      drawnTile: 'm2',
    });
    const legal = allDiscardActions([...view.hand, 'm2']);
    view.legalActions = legal;

    for (const seed of [1, 6, 21]) {
      expect(choose(view, legal, seed), '非幺九的 m2 不应保留').toEqual({
        type: 'discard',
        tile: 'm2',
      });
    }
  });

  it('决策不应修改入参 view 与 legalActions', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s5 s9 z1 z1',
      drawnTile: 'z5',
    });
    const legal = allDiscardActions([...view.hand, 'z5']);
    view.legalActions = legal;
    const viewSnapshot = jsonClone(view);
    const legalSnapshot = jsonClone(legal);

    choose(view, legal, 8);

    expect(view).toEqual(viewSnapshot);
    expect(legal).toEqual(legalSnapshot);
  });
});

describe('normal 难度带副露出牌', () => {
  it('吃碰后的 14 - 3m 手牌仍按向听与有效进张选择出牌', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p1 s1 s2 s9',
      melds: { 0: [pengMeldView('z5', 1)] },
    });
    const legal = allDiscardActions(view.hand);
    view.legalActions = legal;

    for (const seed of [1, 4, 19]) {
      expect(choose(view, legal, seed)).toEqual({ type: 'discard', tile: 's9' });
    }
  });
});

describe('normal 难度自杠决策', () => {
  it('暗杠后向听与进张不损失时应选择暗杠', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 z1 z1 z1 z5',
      drawnTile: 'z1',
    });
    const legal: Action[] = [
      { type: 'selfGang', gangKind: 'concealed', tile: 'z1' },
      ...allDiscardActions([...view.hand, 'z1']),
    ];
    view.legalActions = legal;

    expect(choose(view, legal, 2)).toEqual({
      type: 'selfGang',
      gangKind: 'concealed',
      tile: 'z1',
    });
  });

  it('暗杠会破坏听牌、提高向听数时应放弃暗杠并正常出牌', () => {
    const view = makeView({
      hand: 'm1 m1 m1 m1 m2 m3 p4 p5 p6 s4 s5 s6 z1',
      drawnTile: 'z2',
    });
    const legal: Action[] = [
      { type: 'selfGang', gangKind: 'concealed', tile: 'm1' },
      ...allDiscardActions([...view.hand, 'z2']),
    ];
    view.legalActions = legal;

    expect(choose(view, legal, 4)).toEqual({ type: 'discard', tile: 'z1' });
  });

  it('补杠不使向听与进张变差时应选择补杠', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 z5',
      drawnTile: 'z1',
      melds: { 0: [pengMeldView('z1', 1)] },
    });
    const legal: Action[] = [
      { type: 'selfGang', gangKind: 'added', tile: 'z1' },
      ...allDiscardActions([...view.hand, 'z1']),
    ];
    view.legalActions = legal;

    expect(choose(view, legal, 5)).toEqual({
      type: 'selfGang',
      gangKind: 'added',
      tile: 'z1',
    });
  });
});

describe('normal 难度吃碰杠响应', () => {
  it('吃后向听数下降时应选择进张更优的吃法', () => {
    const view = makeView({
      hand: 'm1 m2 m3 p1 p2 p3 s1 s2 s4 s5 z1 z1 z5',
      phase: 'claim',
      discards: [{ tile: 's3', seat: 3, turn: 6, fromLastTileDraw: false }],
      legalActions: [
        { type: 'claim', claim: { kind: 'chi', tiles: ['s1', 's2'] } },
        { type: 'claim', claim: { kind: 'chi', tiles: ['s4', 's5'] } },
        { type: 'claim', claim: { kind: 'pass' } },
      ],
    });

    expect(choose(view, view.legalActions, 6)).toEqual({
      type: 'claim',
      claim: { kind: 'chi', tiles: ['s1', 's2'] },
    });
  });

  it('吃后向听数不变且有效进张未提高时应选择过', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
      phase: 'claim',
      discards: [{ tile: 's3', seat: 3, turn: 6, fromLastTileDraw: false }],
      legalActions: [
        { type: 'claim', claim: { kind: 'chi', tiles: ['s1', 's2'] } },
        { type: 'claim', claim: { kind: 'pass' } },
      ],
    });

    expect(choose(view, view.legalActions, 6)).toEqual({
      type: 'claim',
      claim: { kind: 'pass' },
    });
  });

  it('碰后向听数下降时应选择碰', () => {
    const view = makeView({
      hand: 'm1 m2 m3 p1 p2 p3 s1 s2 s9 z1 z1 z5 z5',
      phase: 'claim',
      discards: [{ tile: 'z5', seat: 1, turn: 8, fromLastTileDraw: false }],
      legalActions: [
        { type: 'claim', claim: { kind: 'peng' } },
        { type: 'claim', claim: { kind: 'pass' } },
      ],
    });

    expect(choose(view, view.legalActions, 6)).toEqual({
      type: 'claim',
      claim: { kind: 'peng' },
    });
  });

  it('碰后向听不变但有效进张减少、会破坏听牌时应选择过', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 z5 z5',
      phase: 'claim',
      discards: [{ tile: 'z5', seat: 1, turn: 8, fromLastTileDraw: false }],
      legalActions: [
        { type: 'claim', claim: { kind: 'peng' } },
        { type: 'claim', claim: { kind: 'pass' } },
      ],
    });

    expect(choose(view, view.legalActions, 6)).toEqual({
      type: 'claim',
      claim: { kind: 'pass' },
    });
  });

  it('明杠不损失向听与进张时应选择明杠', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 z5 z5 z5 z1',
      phase: 'claim',
      wallRemaining: 40,
      discards: [{ tile: 'z5', seat: 1, turn: 8, fromLastTileDraw: false }],
      legalActions: [
        { type: 'claim', claim: { kind: 'gang' } },
        { type: 'claim', claim: { kind: 'peng' } },
        { type: 'claim', claim: { kind: 'pass' } },
      ],
    });

    expect(choose(view, view.legalActions, 6)).toEqual({
      type: 'claim',
      claim: { kind: 'gang' },
    });
  });
});
