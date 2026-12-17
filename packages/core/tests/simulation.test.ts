import { describe, expect, it } from 'vitest';
import {
  applyAction,
  assertValidGameState,
  createGame,
  DEFAULT_RULE_CONFIG,
  getLegalActions,
  nextUint32,
  type Action,
  type GameState,
  type SeatIndex,
} from '../src/index';

interface SimulationResult {
  state: GameState;
  steps: number;
  actionLog: string[];
}

function pickIndex(rngState: number, length: number): { state: number; index: number } {
  const next = nextUint32(rngState);
  return { state: next.state, index: next.value % length };
}

function runGame(seed: number): SimulationResult {
  let state = createGame(DEFAULT_RULE_CONFIG, seed);
  let rngState = (seed ^ 0x9e3779b9) >>> 0;
  const actionLog: string[] = [];
  let steps = 0;

  while (state.phase !== 'ended' && steps < 2000) {
    assertValidGameState(state);

    let seat: SeatIndex;
    let legal: Action[];
    if (state.phase === 'claim') {
      const pending = state.pendingClaims;
      if (!pending) throw new Error('claim 阶段缺少 pendingClaims');
      const nextSeat = pending.eligibleSeats.find(
        (candidate) => pending.responses[candidate] === null,
      );
      if (nextSeat === undefined) throw new Error('claim 阶段没有待响应座位');
      seat = nextSeat;
      legal = getLegalActions(state, nextSeat);
    } else {
      seat = state.currentSeat;
      legal = getLegalActions(state, seat);
    }
    if (legal.length === 0) throw new Error(`没有合法动作：phase=${state.phase}, seat=${seat}`);

    let action: Action;
    if (state.phase === 'claim') {
      const huAction = legal.find(
        (candidate) => candidate.type === 'claim' && candidate.claim.kind === 'hu',
      );
      if (huAction) {
        action = huAction;
      } else {
        const picked = pickIndex(rngState, 100);
        rngState = picked.state;
        const nonPass = legal.filter(
          (candidate) => candidate.type === 'claim' && candidate.claim.kind !== 'pass',
        );
        if (nonPass.length > 0 && picked.index < 15) {
          const chosen = pickIndex(rngState, nonPass.length);
          rngState = chosen.state;
          action = nonPass[chosen.index]!;
        } else {
          action = legal.find(
            (candidate) => candidate.type === 'claim' && candidate.claim.kind === 'pass',
          )!;
        }
      }
    } else {
      const selfHu = legal.find((candidate) => candidate.type === 'selfHu');
      if (selfHu) {
        action = selfHu;
      } else if (state.drawnTiles[seat] !== null) {
        const picked = pickIndex(rngState, 100);
        rngState = picked.state;
        const gangs = legal.filter((candidate) => candidate.type === 'selfGang');
        if (gangs.length > 0 && picked.index < 10) {
          const chosen = pickIndex(rngState, gangs.length);
          rngState = chosen.state;
          action = gangs[chosen.index]!;
        } else {
          const discards = legal.filter((candidate) => candidate.type === 'discard');
          const chosen = pickIndex(rngState, discards.length);
          rngState = chosen.state;
          action = discards[chosen.index]!;
        }
      } else {
        const discards = legal.filter((candidate) => candidate.type === 'discard');
        const chosen = pickIndex(rngState, discards.length);
        rngState = chosen.state;
        action = discards[chosen.index]!;
      }
    }

    const result = applyAction(state, seat, action);
    state = result.state;
    steps += 1;
    actionLog.push(`${seat}:${JSON.stringify(action)}`);
  }

  assertValidGameState(state);
  return { state, steps, actionLog };
}

describe('整局随机合法动作模拟', () => {
  it('相同种子与相同策略重放得到完全一致的牌局', () => {
    const first = runGame(20261216);
    const second = runGame(20261216);

    expect(first.state).toEqual(second.state);
    expect(first.actionLog).toEqual(second.actionLog);
    expect(first.state.phase).toBe('ended');
  });

  it('1000 局模拟全部正常结束且每一步满足不变量', () => {
    const startedAt = Date.now();
    let wins = 0;
    let draws = 0;

    for (let seed = 1; seed <= 1000; seed += 1) {
      const result = runGame(seed);
      expect(result.state.phase, `seed=${seed} 应在有限步内结束`).toBe('ended');
      expect(result.state.end, `seed=${seed} 应有结束结果`).not.toBeNull();
      if (result.state.end?.type === 'win') wins += 1;
      if (result.state.end?.type === 'draw') draws += 1;
    }

    expect(wins + draws).toBe(1000);
    const elapsed = Date.now() - startedAt;
    expect(elapsed, `1000 局模拟耗时 ${elapsed}ms，应不超过 60s`).toBeLessThan(60_000);
  }, 120_000);
});
