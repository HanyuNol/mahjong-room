import { chooseActionOrThrow } from './choose';
import { createSeededRng } from './rng';
import type { BotRequest, BotResponse } from './types';

/**
 * 纯消息适配器：用 request.seed 创建确定性随机源并返回 requestId 对应的动作。
 * 不创建线程、不读取时钟；空动作或内部异常返回 error，由外层兜底。
 */
export function handleBotRequest(request: BotRequest): BotResponse {
  const requestId = typeof request?.requestId === 'string' ? request.requestId : '';
  try {
    if (!request || !Array.isArray(request.legalActions) || request.legalActions.length === 0) {
      return { requestId, error: '没有合法动作可供人机选择' };
    }
    const action = chooseActionOrThrow(request.view, request.legalActions, {
      difficulty: request.difficulty,
      rng: createSeededRng(request.seed),
      deadlineMs: request.deadlineMs,
      minFan: request.minFan,
    });
    return { requestId, action };
  } catch (error) {
    return {
      requestId,
      error: error instanceof Error ? error.message : '人机决策失败',
    };
  }
}
