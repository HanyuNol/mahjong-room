import { describe, expect, it } from 'vitest';
import {
  chooseAction,
  createBot,
  createSeededRng,
  handleBotRequest,
  type BotRequest,
} from '../src/index';
import { allDiscardActions, jsonClone, makeView } from './testUtils';

function requestFor(seed = 1): BotRequest {
  const view = makeView({
    hand: 'm1 m2 m3 m4 m5 m6 p1 p2 p3 s1 s2 s3 z1',
    drawnTile: 'z2',
  });
  const legalActions = allDiscardActions([...view.hand, 'z2']) as BotRequest['legalActions'];
  view.legalActions = legalActions;
  return {
    requestId: `req-${seed}`,
    view,
    legalActions,
    difficulty: 'normal',
    seed,
    deadlineMs: 300,
    minFan: 8,
  };
}

describe('handleBotRequest 纯消息适配器', () => {
  it('应返回带 requestId 的合法动作，且响应可序列化、不包含视图', () => {
    const request = requestFor(7);
    const response = handleBotRequest(request);

    expect(response.requestId).toBe('req-7');
    expect('action' in response).toBe(true);
    if ('action' in response) {
      expect(request.legalActions).toContainEqual(response.action);
      const roundTrip = JSON.parse(JSON.stringify(response)) as Record<string, unknown>;
      expect(roundTrip.requestId).toBe('req-7');
      expect(roundTrip.view).toBeUndefined();
      expect(JSON.stringify(response)).not.toContain('"hand"');
    }
  });

  it('同一请求重放结果一致', () => {
    const request = requestFor(13);

    const first = handleBotRequest(request);
    const second = handleBotRequest(jsonClone(request));

    expect(first).toEqual(second);
  });

  it('空 legalActions 应返回 error 与 requestId', () => {
    const request = requestFor(3);
    request.legalActions = [];
    request.view.legalActions = [];

    const response = handleBotRequest(request);

    expect(response.requestId).toBe('req-3');
    expect('error' in response && typeof response.error === 'string').toBe(true);
    if ('error' in response) {
      expect(response.error.length).toBeGreaterThan(0);
      expect(response.action).toBeUndefined();
    }
  });

  it('内部计算异常时适配器应返回 error 而不是抛出', () => {
    const request = requestFor(3);
    request.view = makeView({ hand: 'm1', legalActions: request.legalActions });

    const response = handleBotRequest(request);

    expect(response.requestId).toBe('req-3');
    expect('error' in response).toBe(true);
  });

  it('createBot 应固定难度并返回合法动作', () => {
    const request = requestFor(21);
    const bot = createBot(request.difficulty);
    const action = bot.chooseAction(request.view, request.legalActions, {
      difficulty: 'easy',
      rng: createSeededRng(21),
      deadlineMs: 300,
    });
    const expected = chooseAction(request.view, request.legalActions, {
      difficulty: 'normal',
      rng: createSeededRng(21),
      deadlineMs: 300,
    });

    expect(request.legalActions).toContainEqual(action);
    expect(action).toEqual(expected);
  });

  it('createBot 不支持未知难度时应抛出 RangeError', () => {
    expect(() => createBot('unknown' as BotRequest['difficulty'])).toThrow(RangeError);
  });
});
