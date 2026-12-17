import { nextInt } from '@mahjong/core';
import type { BotRng } from './types';

/** 创建独立的确定性随机源；相同 seed 产生相同序列，不读写外部状态。 */
export function createSeededRng(seed: number): BotRng {
  let state = seed >>> 0;
  return {
    nextInt(maxExclusive: number): number {
      const next = nextInt(state, maxExclusive);
      state = next.state;
      return next.value;
    },
  };
}
