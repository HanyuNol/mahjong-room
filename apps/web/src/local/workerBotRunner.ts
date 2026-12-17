import type { BotRequest, BotResponse } from '@mahjong/ai';
import type { LocalBotRunner } from './types';

export interface BotWorker {
  postMessage(message: BotRequest): void;
  terminate(): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface WorkerBotRunnerOptions {
  createWorker?: () => BotWorker;
}

interface QueuedRequest {
  request: BotRequest;
  timeoutMs: number;
  resolve: (response: BotResponse) => void;
  reject: (error: Error) => void;
}

interface ActiveRequest extends QueuedRequest {
  timer: ReturnType<typeof setTimeout> | null;
}

function defaultCreateWorker(): BotWorker {
  return new Worker(new URL('./bot.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as BotWorker;
}

function isBotResponse(value: unknown): value is BotResponse {
  if (!value || typeof value !== 'object') return false;
  const object = value as Record<string, unknown>;
  if (typeof object.requestId !== 'string') return false;
  if (typeof object.error === 'string') return true;
  if (!object.action || typeof object.action !== 'object') return false;
  return typeof (object.action as { type?: unknown }).type === 'string';
}

function toError(error: unknown, fallbackMessage: string): Error {
  return error instanceof Error ? error : new Error(fallbackMessage);
}

/**
 * Web Worker 运行器：懒创建 Worker、按 requestId 关联响应、串行处理请求；
 * 超时/Worker 异常时终止当前 Worker 并在下一次请求时重建。
 */
export function createWorkerBotRunner(options: WorkerBotRunnerOptions = {}): LocalBotRunner {
  const createWorker = options.createWorker ?? defaultCreateWorker;
  const queue: QueuedRequest[] = [];
  let worker: BotWorker | null = null;
  let active: ActiveRequest | null = null;
  let disposed = false;

  function terminateWorker(): void {
    if (worker === null) return;
    const current = worker;
    worker = null;
    current.onmessage = null;
    current.onerror = null;
    current.terminate();
  }

  function finishActive(result: BotResponse | Error, terminate: boolean): void {
    const entry = active;
    if (entry === null) {
      if (terminate) terminateWorker();
      return;
    }
    active = null;
    if (entry.timer !== null) clearTimeout(entry.timer);
    if (terminate) terminateWorker();
    if (result instanceof Error) {
      entry.reject(result);
    } else {
      entry.resolve(result);
    }
    processNext();
  }

  function processNext(): void {
    if (disposed || active !== null || queue.length === 0) return;
    const item = queue.shift()!;
    let instance: BotWorker;
    try {
      worker ??= createWorker();
      instance = worker;
    } catch (error) {
      item.reject(toError(error, '创建人机 Worker 失败'));
      processNext();
      return;
    }

    const entry: ActiveRequest = { ...item, timer: null };
    active = entry;
    instance.onmessage = (event) => {
      if (active !== entry) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if ((data as { requestId?: unknown }).requestId !== entry.request.requestId) return;
      if (!isBotResponse(data)) {
        finishActive(new Error('人机响应格式不合法'), true);
        return;
      }
      finishActive(data, false);
    };
    instance.onerror = () => {
      if (active !== entry) return;
      finishActive(new Error('人机 Worker 异常'), true);
    };

    entry.timer = setTimeout(() => {
      if (active !== entry) return;
      finishActive(new Error('人机决策超时'), true);
    }, item.timeoutMs);

    try {
      instance.postMessage(item.request);
    } catch (error) {
      if (active === entry) {
        finishActive(toError(error, '人机请求发送失败'), true);
      }
    }
  }

  return {
    request(request, timeoutMs): Promise<BotResponse> {
      if (disposed) {
        return Promise.reject(new Error('人机执行器已关闭'));
      }
      return new Promise<BotResponse>((resolve, reject) => {
        queue.push({ request, timeoutMs, resolve, reject });
        processNext();
      });
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      const error = new Error('人机执行器已关闭');
      terminateWorker();
      const entry = active;
      active = null;
      if (entry !== null) {
        if (entry.timer !== null) clearTimeout(entry.timer);
        entry.reject(error);
      }
      while (queue.length > 0) {
        queue.shift()!.reject(error);
      }
    },
  };
}
