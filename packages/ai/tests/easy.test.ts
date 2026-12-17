import { describe, expect, it } from 'vitest';
import type { Action } from '@mahjong/core';
import { chooseAction, createSeededRng, type BotContext, type Difficulty } from '../src/index';
import { allDiscardActions, jsonClone, makeView } from './testUtils';

function context(seed: number, difficulty: Difficulty = 'easy'): BotContext {
  return { difficulty, rng: createSeededRng(seed), deadlineMs: 300 };
}

describe('easy 难度行为', () => {
  it('固定 seed 下可复现，且随机出牌会出现非最优选择', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
      drawnTile: 'z2',
    });
    const legal = allDiscardActions([...view.hand, 'z2']);
    view.legalActions = legal;
    const suboptimal = new Set<string>();
    const optimal = new Set<string>();

    for (let seed = 1; seed <= 120; seed += 1) {
      const first = chooseAction(view, legal, context(seed));
      const repeat = chooseAction(view, legal, context(seed));
      expect(first, '同 seed 的 easy 决策应可复现').toEqual(repeat);
      expect(first.type).toBe('discard');
      if (first.type === 'discard') {
        expect(legal).toContainEqual(first);
        if (first.tile === 'z1' || first.tile === 'z2') {
          optimal.add(first.tile);
        } else {
          suboptimal.add(first.tile);
        }
      }
    }

    expect(optimal.size, '应保留基础向听选牌').toBeGreaterThan(0);
    expect(suboptimal.size, '40% 随机出牌应产生次优选择').toBeGreaterThan(0);
  });

  it('normal 与 easy 在构造场景上可观察到行为差异', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
      drawnTile: 'z2',
    });
    const legal = allDiscardActions([...view.hand, 'z2']);
    view.legalActions = legal;
    let differed = false;

    for (let seed = 1; seed <= 40; seed += 1) {
      const normalAction = chooseAction(view, legal, context(seed, 'normal'));
      const easyAction = chooseAction(view, legal, context(seed, 'easy'));
      if (normalAction.type === 'discard' && easyAction.type === 'discard') {
        if (normalAction.tile !== easyAction.tile) {
          differed = true;
          break;
        }
      }
    }

    expect(differed, '固定 seed 序列中 easy 应至少一次不同于 normal').toBe(true);
  });

  it('响应阶段应以过为主并偶尔选择合法吃碰杠', () => {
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
    let passCount = 0;
    let claimCount = 0;

    for (let seed = 1; seed <= 120; seed += 1) {
      const action = chooseAction(view, view.legalActions, context(seed));
      expect(view.legalActions).toContainEqual(action);
      if (action.type === 'claim' && action.claim.kind === 'pass') {
        passCount += 1;
      } else {
        claimCount += 1;
      }
    }

    expect(passCount, '多数情况应选择过').toBeGreaterThan(claimCount);
    expect(claimCount, '少数情况应尝试吃/碰/杠响应').toBeGreaterThan(0);
  });

  it('暗杠以低概率尝试，否则优先出牌', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 z1 z1 z1 z5',
      drawnTile: 'z1',
    });
    const selfGang: Action = { type: 'selfGang', gangKind: 'concealed', tile: 'z1' };
    const legal: Action[] = [selfGang, ...allDiscardActions([...view.hand, 'z1'])];
    view.legalActions = legal;
    let gangCount = 0;
    let discardCount = 0;

    for (let seed = 1; seed <= 200; seed += 1) {
      const action = chooseAction(view, legal, context(seed));
      expect(legal).toContainEqual(action);
      if (action.type === 'selfGang') {
        gangCount += 1;
      } else {
        discardCount += 1;
      }
    }

    expect(gangCount, '低概率仍应出现暗杠').toBeGreaterThan(0);
    expect(discardCount, '大多数情况应优先出牌').toBeGreaterThan(gangCount);
  });

  it('easy 决策不应修改入参 view 与 legalActions', () => {
    const view = makeView({
      hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
      drawnTile: 'z2',
    });
    const legal = allDiscardActions([...view.hand, 'z2']);
    view.legalActions = legal;
    const viewSnapshot = jsonClone(view);
    const legalSnapshot = jsonClone(legal);

    chooseAction(view, legal, context(9));

    expect(view).toEqual(viewSnapshot);
    expect(legal).toEqual(legalSnapshot);
  });
});
