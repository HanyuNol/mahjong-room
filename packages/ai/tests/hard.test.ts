import { describe, expect, it } from 'vitest';
import type { Action, Tile } from '@mahjong/core';
import {
  chooseAction,
  createBot,
  createSeededRng,
  type BotContext,
  type BotResponse,
} from '../src/index';
import {
  calculateHandPotential,
  calculateOpponentThreat,
  calculateTileDanger,
  evaluateTenpaiValue,
  hardSimulationSamples,
} from '../src/hard';
import { handleBotRequest } from '../src/worker';
import { allDiscardActions, jsonClone, makeView, pengMeldView, tiles } from './testUtils';

function context(seed = 1, deadlineMs = 300): BotContext {
  return { difficulty: 'hard', rng: createSeededRng(seed), deadlineMs };
}

function choose(
  view: ReturnType<typeof makeView>,
  legal: readonly Action[],
  seed = 1,
  deadlineMs = 300,
): Action {
  return chooseAction(view, legal, context(seed, deadlineMs));
}

describe('hard 难度基础与确定性', () => {
  it('必胜动作优先且 createBot/handleBotRequest 支持 hard', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z2',
      drawnTile: 'z2',
    });
    const legal: Action[] = [{ type: 'selfHu' }, ...allDiscardActions([...view.hand, 'z2'])];
    view.legalActions = legal;
    expect(choose(view, legal, 3)).toEqual({ type: 'selfHu' });

    const bot = createBot('hard');
    const action = bot.chooseAction(view, legal, context(3));
    expect(action).toEqual({ type: 'selfHu' });

    const response: BotResponse = handleBotRequest({
      requestId: 'hard-1',
      view,
      legalActions: legal,
      difficulty: 'hard',
      seed: 7,
      deadlineMs: 300,
      minFan: 8,
    });
    expect(response).toEqual({ requestId: 'hard-1', action: { type: 'selfHu' } });
  });

  it('同输入同 seed/deadlineMs 决策完全确定且不修改入参', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s5 s9 z1 z1',
      drawnTile: 'z5',
    });
    const legal = allDiscardActions([...view.hand, 'z5']);
    view.legalActions = legal;
    const viewSnapshot = jsonClone(view);
    const legalSnapshot = jsonClone(legal);

    for (const seed of [1, 2, 7, 19, 99]) {
      const first = choose(view, legal, seed);
      const second = choose(view, legal, seed);
      expect(first, '同 seed 重复决策应一致').toEqual(second);
      expect(legal).toContainEqual(first);
    }
    expect(view).toEqual(viewSnapshot);
    expect(legal).toEqual(legalSnapshot);
  });

  it('按 deadlineMs 派生确定性有界模拟预算且不读时钟', () => {
    expect(hardSimulationSamples(0)).toBe(1);
    expect(hardSimulationSamples(300)).toBe(2);
    expect(hardSimulationSamples(350)).toBe(2);
    expect(hardSimulationSamples(500)).toBe(4);
    expect(hardSimulationSamples(1000)).toBe(6);
    expect(hardSimulationSamples(5000)).toBe(6);
  });

  it('无合法动作抛错、非法难度/非法动作由外层兜底', () => {
    const view = makeView({ hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1' });
    expect(() => choose(view, [], 1)).toThrow();
    expect(() =>
      chooseAction(view, [{ type: 'discard', tile: 'm1' }], {
        difficulty: 'impossible' as never,
        rng: createSeededRng(1),
        deadlineMs: 300,
      }),
    ).not.toThrow();
    expect(
      chooseAction(view, [{ type: 'discard', tile: 'm1' }], {
        difficulty: 'hard',
        rng: createSeededRng(1),
        deadlineMs: 300,
      }),
    ).toEqual({ type: 'discard', tile: 'm1' });
  });
});

describe('hard 难度番型价值取舍', () => {
  it('听牌形态用 evaluateWin 识别高番纯一色听牌 vs 低番/未达 8 番听牌', () => {
    const pureHand: Tile[] = tiles('m1 m2 m3 m4 m5 m6 m7 m8 m9 m1 m1 m1 m5');
    const lowHand: Tile[] = tiles('m1 m2 m3 m4 m5 m6 p1 p2 p3 z2');
    const pureView = makeView({ hand: pureHand });
    const lowView = makeView({
      hand: lowHand,
      melds: { 0: [pengMeldView('z5', 1)] },
    });
    const lowMelds = [
      {
        kind: 'peng' as const,
        tiles: ['z5', 'z5', 'z5'] as [Tile, Tile, Tile],
        fromSeat: 1 as const,
      },
    ];

    const pureValue = evaluateTenpaiValue(pureView, pureHand, []);
    const lowValue = evaluateTenpaiValue(lowView, lowHand, lowMelds);
    expect(pureValue, '清一色听牌应识别为正价值').toBeGreaterThan(0);
    expect(lowValue, '未达 8 番的听牌不计有效番值').toBe(0);
    expect(
      evaluateTenpaiValue(lowView, lowHand, lowMelds, undefined, 0),
      '0 番门槛下低番听牌应计入价值',
    ).toBeGreaterThan(0);
  });

  it('BotContext.minFan 会被传递给 hard 决策且非法门槛由外层兜底', () => {
    const view = makeView({ hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 z2 z2 z2 z5' });
    const legal = allDiscardActions([...view.hand, 'z5']);
    view.legalActions = legal;
    const contextWithMinFan: BotContext = {
      difficulty: 'hard',
      rng: createSeededRng(9),
      deadlineMs: 300,
      minFan: 0,
    };
    const chosen = chooseAction(view, legal, contextWithMinFan);
    expect(legal).toContainEqual(chosen);
    const invalid = chooseAction(view, legal, {
      difficulty: 'hard',
      rng: createSeededRng(9),
      deadlineMs: 300,
      minFan: -1,
    });
    expect(legal).toContainEqual(invalid);
  });

  it('番潜力启发式偏好清/混一色、门清与花牌', () => {
    const flushView = makeView({ hand: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 m1 m1' });
    const mixedView = makeView({ hand: 'm1 m2 m3 p1 p2 p3 s1 s2 s3 z1 z2' });
    expect(calculateHandPotential(flushView, flushView.hand, [])).toBeGreaterThan(
      calculateHandPotential(mixedView, mixedView.hand, []),
    );

    const openView = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2',
      melds: { 0: [pengMeldView('z5', 1)] },
    });
    const concealedView = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2',
    });
    expect(calculateHandPotential(concealedView, concealedView.hand, [])).toBeGreaterThan(
      calculateHandPotential(openView, openView.hand, openView.melds[0]),
    );
  });

  it('两路均可听牌时优先保留纯一色高番路线而不是混一色低番路线', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 m1 m1 m1 m5',
      drawnTile: 'z5',
      discards: [
        { tile: 'z5', seat: 1, turn: 1, fromLastTileDraw: false },
        { tile: 'z5', seat: 2, turn: 2, fromLastTileDraw: false },
      ],
    });
    const legal = allDiscardActions([...view.hand, 'z5']);
    view.legalActions = legal;

    for (const seed of [1, 2, 5, 13]) {
      expect(choose(view, legal, seed), '应打掉字牌保留清一色听牌').toEqual({
        type: 'discard',
        tile: 'z5',
      });
    }
  });
});

describe('hard 难度读牌与防守', () => {
  it('公开副露/弃牌越多对手威胁越高，副露会按花色提高危险度', () => {
    const calm = makeView({ hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z2' });
    const threatened = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z2',
      melds: {
        1: [pengMeldView('m8', 0), pengMeldView('m9', 0)],
      },
      discards: [
        { tile: 'p1', seat: 1, turn: 1, fromLastTileDraw: false },
        { tile: 'p2', seat: 1, turn: 2, fromLastTileDraw: false },
        { tile: 'p3', seat: 1, turn: 3, fromLastTileDraw: false },
      ],
      wallRemaining: 30,
    });
    expect(calculateOpponentThreat(threatened, 1)).toBeGreaterThan(
      calculateOpponentThreat(calm, 1) + 30,
    );

    const dangerMan = calculateTileDanger(threatened, 'm7');
    const dangerHonor = calculateTileDanger(threatened, 'z2');
    expect(dangerMan, '对手万子副露下 m7 应比字牌危险').toBeGreaterThan(dangerHonor);
  });

  it('对手威胁高且向听/进张相同时优先打安全牌而不是危险中张', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 m7 p1 p2 p3 s1 s2 s3 z2',
      melds: {
        1: [pengMeldView('m8', 0), pengMeldView('m9', 0)],
      },
      discards: [
        { tile: 'p1', seat: 1, turn: 1, fromLastTileDraw: false },
        { tile: 'p2', seat: 1, turn: 2, fromLastTileDraw: false },
        { tile: 'p3', seat: 1, turn: 3, fromLastTileDraw: false },
        { tile: 'p4', seat: 1, turn: 4, fromLastTileDraw: false },
        { tile: 'p5', seat: 1, turn: 5, fromLastTileDraw: false },
        { tile: 'p6', seat: 1, turn: 6, fromLastTileDraw: false },
        { tile: 'p7', seat: 1, turn: 7, fromLastTileDraw: false },
      ],
      wallRemaining: 26,
    });
    const legal = allDiscardActions(view.hand);
    view.legalActions = legal;
    const dangerM7 = calculateTileDanger(view, 'm7');
    const dangerZ2 = calculateTileDanger(view, 'z2');
    expect(dangerM7).toBeGreaterThan(dangerZ2);

    for (const seed of [1, 3, 8, 21]) {
      const action = choose(view, legal, seed);
      expect(action, '同向听同进张时应选择安全字牌 z2').toEqual({
        type: 'discard',
        tile: 'z2',
      });
    }
  });
});

describe('hard 难度副露与杠决策', () => {
  it('吃后向听数不变且进张未提高时应选择过', () => {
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

  it('碰后能明显推进向听时应接受副露', () => {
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

  it('高价值门清手牌面对低收益吃牌应保持门清（选择过）', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 m7 m8 m9 m1 m1 m1 m5',
      phase: 'claim',
      discards: [{ tile: 'z5', seat: 3, turn: 5, fromLastTileDraw: false }],
      legalActions: [
        { type: 'claim', claim: { kind: 'chi', tiles: ['m4', 'm5'] } },
        { type: 'claim', claim: { kind: 'pass' } },
      ],
    });
    expect(choose(view, view.legalActions, 2)).toEqual({
      type: 'claim',
      claim: { kind: 'pass' },
    });
  });

  it('自摸杠候选保持合法动作且不产生非法结果', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 z1 z1 z1 z5',
      drawnTile: 'z1',
    });
    const legal: Action[] = [
      { type: 'selfGang', gangKind: 'concealed', tile: 'z1' },
      ...allDiscardActions([...view.hand, 'z1']),
    ];
    view.legalActions = legal;
    const action = choose(view, legal, 2);
    expect(legal).toContainEqual(action);
  });
});
