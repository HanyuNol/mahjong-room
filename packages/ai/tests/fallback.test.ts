import { describe, expect, it } from 'vitest';
import type { Action } from '@mahjong/core';
import {
  chooseAction,
  createSeededRng,
  fallbackAction,
  type BotContext,
  type Difficulty,
} from '../src/index';
import { allDiscardActions, makeView } from './testUtils';

function context(difficulty: Difficulty, seed = 1): BotContext {
  return { difficulty, rng: createSeededRng(seed), deadlineMs: 300 };
}

describe('fallbackAction 与基础兜底', () => {
  const discardM1: Action = { type: 'discard', tile: 'm1' };
  const discardM9: Action = { type: 'discard', tile: 'm9' };
  const pass: Action = { type: 'claim', claim: { kind: 'pass' } };
  const peng: Action = { type: 'claim', claim: { kind: 'peng' } };
  const selfGang: Action = { type: 'selfGang', gangKind: 'concealed', tile: 'z1' };

  it('fallbackAction 应优先选择 pass', () => {
    expect(fallbackAction([discardM1, selfGang, peng, pass])).toEqual(pass);
  });

  it('fallbackAction 无 pass 时应选择第一张 discard，否则选择首个动作', () => {
    expect(fallbackAction([selfGang, discardM9, discardM1])).toEqual(discardM9);
    expect(fallbackAction([selfGang, { type: 'selfHu' }])).toEqual(selfGang);
  });

  it('fallbackAction 面对空合法动作应抛出 RangeError', () => {
    expect(() => fallbackAction([])).toThrow(RangeError);
  });

  it('createSeededRng 同 seed 序列一致且值域正确', () => {
    const first = createSeededRng(42);
    const second = createSeededRng(42);
    const sequenceA = Array.from({ length: 20 }, () => first.nextInt(7));
    const sequenceB = Array.from({ length: 20 }, () => second.nextInt(7));

    expect(sequenceA).toEqual(sequenceB);
    expect(sequenceA.every((value) => value >= 0 && value < 7)).toBe(true);
    expect(() => first.nextInt(0)).toThrow(RangeError);
  });

  it('chooseAction 对非法难度应安全回退到合法兜底动作', () => {
    const view = makeView({ hand: 'm1', legalActions: [discardM1, discardM9] });

    const action = chooseAction(view, [discardM1, discardM9], {
      difficulty: 'unknown' as Difficulty,
      rng: createSeededRng(1),
      deadlineMs: 300,
    });

    expect(action).toEqual(discardM1);
  });

  it('chooseAction 遇到内部计算异常时应回退到 fallbackAction 而非抛出', () => {
    const view = makeView({
      hand: 'm1',
      legalActions: [discardM1, discardM9],
    });

    const action = chooseAction(view, view.legalActions, context('normal'));

    expect(action).toEqual(discardM1);
  });

  it('chooseAction 空合法动作应抛出 RangeError', () => {
    const view = makeView({ hand: 'm1', legalActions: [] });

    expect(() => chooseAction(view, [], context('easy'))).toThrow(RangeError);
    expect(() => chooseAction(view, [], context('normal'))).toThrow(RangeError);
  });

  it('chooseAction 仅有一个合法动作时直接返回该动作（即使手牌视图异常）', () => {
    const onlyAction: Action = { type: 'selfHu' };
    const view = makeView({ hand: 'm1', legalActions: [onlyAction] });

    expect(chooseAction(view, [onlyAction], context('normal'))).toEqual(onlyAction);
  });

  it.each(['easy', 'normal'] as const)(
    '%s 难度遇到全不靠等特殊和牌结构时仍应立即和牌',
    (difficulty) => {
      const view = makeView({
        hand: 'm1 m4 m7 p2 p5 p8 s3 s6 s9 z1 z2 z3 z4 z5',
        legalActions: [
          { type: 'selfHu' },
          ...allDiscardActions('m1 m4 m7 p2 p5 p8 s3 s6 s9 z1 z2 z3 z4 z5'),
        ],
      });

      expect(chooseAction(view, view.legalActions, context(difficulty, 8))).toEqual({
        type: 'selfHu',
      });
    },
  );

  it.each(['easy', 'normal'] as const)(
    '%s 难度存在 selfHu 与 claim.hu 时应立即和牌',
    (difficulty) => {
      const discardView = makeView({
        hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
        drawnTile: 'z1',
        legalActions: [
          { type: 'selfHu' },
          ...allDiscardActions('m1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1'),
        ],
      });
      const selfHu = discardView.legalActions.find((action) => action.type === 'selfHu');
      expect(selfHu).toBeDefined();
      expect(chooseAction(discardView, discardView.legalActions, context(difficulty, 3))).toEqual(
        selfHu,
      );

      const huClaim: Action = { type: 'claim', claim: { kind: 'hu' } };
      const chiClaim: Action = {
        type: 'claim',
        claim: { kind: 'chi', tiles: ['s1', 's2'] },
      };
      const passClaim: Action = { type: 'claim', claim: { kind: 'pass' } };
      const claimView = makeView({
        hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 z1 z1',
        phase: 'claim',
        legalActions: [chiClaim, huClaim, passClaim],
      });
      expect(chooseAction(claimView, claimView.legalActions, context(difficulty, 3))).toEqual(
        huClaim,
      );
    },
  );
});
