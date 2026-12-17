import { describe, expect, it } from 'vitest';
import type { Action, PlayerView } from '@mahjong/core';
import type { BotRequest, BotResponse } from '@mahjong/ai';
import { createWorkerBotRunner, type BotWorker } from '../src/local/workerBotRunner';

class FakeWorker implements BotWorker {
  posted: BotRequest[] = [];
  terminated = false;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;

  postMessage(message: BotRequest): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  respond(data: unknown): void {
    this.onmessage?.({ data });
  }

  fail(): void {
    this.onerror?.(new Error('模拟 Worker 故障'));
  }
}

function makeRequest(requestId: string, seat: 0 | 1 | 2 | 3 = 1): BotRequest {
  const legalActions: Action[] = [{ type: 'claim', claim: { kind: 'pass' } }];
  const view: PlayerView = {
    seat,
    dealerSeat: 0,
    roundWind: 'east',
    seatWind: 'east',
    hand: ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'p1', 'p2', 'p3', 's1', 's2', 'z1', 'z2'],
    drawnTile: null,
    flowers: [[], [], [], []],
    melds: [[], [], [], []],
    discards: [],
    wallRemaining: 60,
    scores: [0, 0, 0, 0],
    currentSeat: 0,
    phase: 'claim',
    legalActions,
    end: null,
    settlement: null,
    revealedHands: null,
  };
  return {
    requestId,
    view,
    legalActions,
    difficulty: 'easy',
    seed: 7,
    deadlineMs: 300,
    minFan: 8,
  };
}

function passResponse(requestId: string): BotResponse {
  return { requestId, action: { type: 'claim', claim: { kind: 'pass' } } };
}

describe('WorkerBotRunner', () => {
  it('按 requestId 关联响应、忽略不匹配响应，并串行处理请求队列', async () => {
    const workers: FakeWorker[] = [];
    const runner = createWorkerBotRunner({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const first = makeRequest('r1');
    const second = makeRequest('r2');
    const p1 = runner.request(first, 100);
    const p2 = runner.request(second, 100);

    expect(workers).toHaveLength(1);
    expect(workers[0]!.posted.map((request) => request.requestId)).toEqual(['r1']);
    expect(JSON.stringify(workers[0]!.posted[0])).not.toContain('"game"');

    let settled = false;
    void p1.then(() => {
      settled = true;
    });
    workers[0]!.respond(passResponse('other'));
    await Promise.resolve();
    expect(settled, '不匹配 requestId 的响应应被忽略').toBe(false);

    workers[0]!.respond(passResponse('r1'));
    await expect(p1).resolves.toEqual(passResponse('r1'));
    expect(workers[0]!.posted.map((request) => request.requestId)).toEqual(['r1', 'r2']);
    workers[0]!.respond(passResponse('r2'));
    await expect(p2).resolves.toEqual(passResponse('r2'));
    runner.dispose();
    expect(workers[0]!.terminated).toBe(true);
  });

  it('超时终止当前 Worker 并拒绝请求，下一次请求重建 Worker', async () => {
    const workers: FakeWorker[] = [];
    const runner = createWorkerBotRunner({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });

    const slow = runner.request(makeRequest('slow'), 15);
    await expect(slow).rejects.toThrow('超时');
    expect(workers[0]!.terminated).toBe(true);

    const fast = runner.request(makeRequest('fast'), 100);
    expect(workers).toHaveLength(2);
    workers[1]!.respond(passResponse('fast'));
    await expect(fast).resolves.toEqual(passResponse('fast'));
    runner.dispose();
  });

  it('Worker error 拒绝待请求并终止，下一次请求可恢复', async () => {
    const workers: FakeWorker[] = [];
    const runner = createWorkerBotRunner({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });

    const failed = runner.request(makeRequest('err'), 100);
    workers[0]!.fail();
    await expect(failed).rejects.toThrow('Worker 异常');
    expect(workers[0]!.terminated).toBe(true);

    const recovered = runner.request(makeRequest('ok'), 100);
    expect(workers).toHaveLength(2);
    workers[1]!.respond(passResponse('ok'));
    await expect(recovered).resolves.toEqual(passResponse('ok'));
    runner.dispose();
  });

  it('匹配 requestId 但格式非法的响应应拒绝并终止 Worker', async () => {
    const workers: FakeWorker[] = [];
    const runner = createWorkerBotRunner({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });

    const pending = runner.request(makeRequest('bad'), 100);
    workers[0]!.respond({ requestId: 'bad', action: { type: 123 } });
    await expect(pending).rejects.toThrow('格式不合法');
    expect(workers[0]!.terminated).toBe(true);
    runner.dispose();
  });

  it('dispose 终止 Worker、拒绝在途与排队请求，且幂等', async () => {
    const workers: FakeWorker[] = [];
    const runner = createWorkerBotRunner({
      createWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const active = runner.request(makeRequest('a'), 100);
    const queued = runner.request(makeRequest('b'), 100);
    runner.dispose();
    runner.dispose();

    await expect(active).rejects.toThrow('已关闭');
    await expect(queued).rejects.toThrow('已关闭');
    expect(workers[0]!.terminated).toBe(true);
    await expect(runner.request(makeRequest('c'), 100)).rejects.toThrow('已关闭');
  });

  it('创建 Worker 失败时拒绝当前请求，后续请求可重试创建', async () => {
    let attempts = 0;
    const workers: FakeWorker[] = [];
    const runner = createWorkerBotRunner({
      createWorker: () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('无法创建 Worker');
        }
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    });

    await expect(runner.request(makeRequest('first'), 100)).rejects.toThrow('无法创建 Worker');
    const second = runner.request(makeRequest('second'), 100);
    expect(workers).toHaveLength(1);
    workers[0]!.respond(passResponse('second'));
    await expect(second).resolves.toEqual(passResponse('second'));
    runner.dispose();
  });
});
