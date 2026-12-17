import type { Tile } from './tiles';

export interface ShuffleResult<T extends string = Tile> {
  tiles: T[];
  rngState: number;
}

/**
 * Mulberry32 伪随机数生成器：输入当前 32 位状态，返回下一个状态与一个 32 位无符号整数。
 * 状态是一个普通 number，便于随 GameState 一起序列化与回放。
 */
export function nextUint32(state: number): { state: number; value: number } {
  const nextState = (state + 0x6d2b79f5) >>> 0;
  let value = nextState;
  value = Math.imul(value ^ (value >>> 15), value | 1);
  value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
  return { state: nextState, value: (value ^ (value >>> 14)) >>> 0 };
}

/** 无偏地生成 [0, maxExclusive) 的整数（用拒绝采样去掉取模偏差）。 */
export function nextInt(state: number, maxExclusive: number): { state: number; value: number } {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new RangeError(`maxExclusive 必须为正整数：${String(maxExclusive)}`);
  }
  if (maxExclusive === 1) {
    return { state, value: 0 };
  }
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  let currentState = state;
  for (;;) {
    const next = nextUint32(currentState);
    currentState = next.state;
    if (next.value < limit) {
      return { state: currentState, value: next.value % maxExclusive };
    }
  }
}

/** 用 Fisher-Yates 洗牌；相同 seed 产生相同排列，不修改入参。 */
export function shuffleTiles<T extends string>(
  tiles: readonly T[],
  seed: number,
): ShuffleResult<T> {
  const result = [...tiles];
  let state = seed >>> 0;
  for (let i = result.length - 1; i > 0; i -= 1) {
    const next = nextInt(state, i + 1);
    state = next.state;
    const j = next.value;
    const current = result[i]!;
    result[i] = result[j]!;
    result[j] = current;
  }
  return { tiles: result, rngState: state };
}
