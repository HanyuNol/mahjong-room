import { describe, expect, it } from 'vitest';
import { chooseAction, createSeededRng, type Difficulty } from '../src/index';
import { allDiscardActions, makeView } from './testUtils';

function percentile95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
  return sorted[index] ?? 0;
}

function measureDecision(difficulty: Difficulty, iterations: number): number {
  const view = makeView({
    hand: 'm1 m2 m4 m5 m7 p1 p3 p5 p8 s2 s5 s8 z1',
    drawnTile: 'm9',
  });
  const legal = allDiscardActions([...view.hand, 'm9']);
  view.legalActions = legal;
  const samples: number[] = [];

  for (let index = 0; index < iterations; index += 1) {
    const start = performance.now();
    chooseAction(view, legal, {
      difficulty,
      rng: createSeededRng(index + 1),
      deadlineMs: 300,
    });
    samples.push(performance.now() - start);
  }
  return percentile95(samples);
}

describe('AI 决策性能预算', () => {
  it('normal 单次决策 P95 应不超过 300ms', () => {
    const p95 = measureDecision('normal', 80);
    expect(p95, `normal P95=${p95.toFixed(2)}ms 应 ≤ 300ms`).toBeLessThanOrEqual(300);
  });

  it('easy 单次决策 P95 应不超过 300ms', () => {
    const p95 = measureDecision('easy', 80);
    expect(p95, `easy P95=${p95.toFixed(2)}ms 应 ≤ 300ms`).toBeLessThanOrEqual(300);
  });

  it('hard 单次决策 P95 应不超过 1000ms', () => {
    const p95 = measureDecision('hard', 30);
    expect(p95, `hard P95=${p95.toFixed(2)}ms 应 ≤ 1000ms`).toBeLessThanOrEqual(1000);
  });
});
