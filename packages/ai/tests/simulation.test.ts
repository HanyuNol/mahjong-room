import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RULE_CONFIG,
  applyAction,
  assertValidGameState,
  createGame,
  getLegalActions,
  getPlayerView,
  type Action,
  type GameState,
  type SeatIndex,
} from '@mahjong/core';
import { chooseAction, createSeededRng, type Difficulty } from '../src/index';

const SEATS = [0, 1, 2, 3] as const;

interface SimulatedAction {
  seat: SeatIndex;
  action: Action;
}

function decisionSeed(gameSeed: number, step: number, seat: SeatIndex): number {
  return (gameSeed * 1000003 + step * 31 + seat) >>> 0;
}

function runAiGame(
  gameSeed: number,
  difficulty: Difficulty,
): { state: GameState; actions: SimulatedAction[] } {
  let state = createGame(DEFAULT_RULE_CONFIG, gameSeed);
  const actions: SimulatedAction[] = [];
  let step = 0;

  while (state.phase !== 'ended') {
    expect(step, '单局步数不应异常增长').toBeLessThan(2000);
    const actSeat =
      state.phase === 'claim'
        ? SEATS.find((seat) => getLegalActions(state, seat).length > 0)
        : state.currentSeat;
    expect(actSeat, '当前阶段应存在可行动座位').toBeDefined();
    if (actSeat === undefined) {
      throw new Error('当前阶段不存在可行动座位');
    }

    const view = getPlayerView(state, actSeat);
    const legal = getLegalActions(state, actSeat);
    expect(legal.length, '可行动座位应有合法动作').toBeGreaterThan(0);
    const action = chooseAction(view, legal, {
      difficulty,
      rng: createSeededRng(decisionSeed(gameSeed, step, actSeat)),
      deadlineMs: 300,
    });
    expect(legal, 'AI 返回动作必须属于当前合法动作').toContainEqual(action);

    state = applyAction(state, actSeat, action).state;
    assertValidGameState(state);
    actions.push({ seat: actSeat, action });
    step += 1;
  }

  expect(state.phase).toBe('ended');
  expect(state.settlement).not.toBeNull();
  expect(state.scores.reduce((sum, score) => sum + score, 0)).toBe(0);
  return { state, actions };
}

describe('AI 与 core 组合整局模拟', () => {
  it.each(['easy', 'normal', 'hard'] as const)(
    '%s 难度整局只产生合法动作并正常结算',
    (difficulty) => {
      for (const seed of [11, 29]) {
        const { state } = runAiGame(seed, difficulty);
        expect(state.end, '整局应产生结束结果').not.toBeNull();
        if (state.end?.type === 'win') {
          expect(state.settlement?.type).toBe('win');
        } else {
          expect(state.settlement?.type).toBe('draw');
        }
      }
    },
    20_000,
  );

  it('同种子同决策序列重放应得到完全相同的动作与终局状态', () => {
    const first = runAiGame(73, 'normal');
    const second = runAiGame(73, 'normal');

    expect(first.actions).toEqual(second.actions);
    expect(first.state).toEqual(second.state);
  });

  it('多个人机座位能对同一 PlayerView 独立作出合法响应并完成整局', () => {
    const { state } = runAiGame(101, 'normal');
    expect(state.phase).toBe('ended');
    expect(state.settlement).not.toBeNull();
  });
});
