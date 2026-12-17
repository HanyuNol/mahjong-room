import { handleBotRequest, type BotResponse } from '@mahjong/ai';
import type { LocalBotRunner } from './types';

/** 直调 AI 执行器：用于无 Worker 环境（Node 单测/SSR）与测试注入。 */
export function createDirectBotRunner(): LocalBotRunner {
  let disposed = false;
  return {
    request(request): Promise<BotResponse> {
      if (disposed) {
        return Promise.reject(new Error('人机执行器已关闭'));
      }
      try {
        return Promise.resolve(handleBotRequest(request));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error('人机决策失败'));
      }
    },
    dispose(): void {
      disposed = true;
    },
  };
}
