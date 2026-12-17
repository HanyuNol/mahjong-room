import { describe, expect, it, vi } from 'vitest';
import { AccountApiError, createAccountApi } from '../src/account/accountApi';
import { parseAccountsEnabled } from '../src/account/config';
import { parseHandHistoryJson, parseOnlineHandRecord } from '../src/online/handHistory';

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function emptyResponse(status = 204): Response {
  return new Response(null, { status });
}

function mockFetch(handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  return vi.fn<typeof fetch>(handler);
}

describe('账号 REST 客户端（accountApi）', () => {
  it('注册/登录发送 JSON、携带 Cookie 凭证并返回账号', async () => {
    const fetchImpl = mockFetch(async (input) => {
      const url = String(input);
      if (url.endsWith('/api/auth/register')) {
        return jsonResponse(
          {
            account: {
              username: 'alice',
              nickname: '爱丽丝',
              createdAt: '2026-12-18T00:00:00.000Z',
            },
          },
          201,
        );
      }
      return jsonResponse({
        account: { username: 'alice', nickname: '爱丽丝', createdAt: '2026-12-18T00:00:00.000Z' },
      });
    });
    const api = createAccountApi({ baseUrl: 'http://127.0.0.1:2567/', fetchImpl });
    const registered = await api.register({
      username: 'alice',
      password: 'password123',
      nickname: '爱丽丝',
    });
    expect(registered).toEqual({
      username: 'alice',
      nickname: '爱丽丝',
      createdAt: '2026-12-18T00:00:00.000Z',
    });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:2567/api/auth/register');
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({
      username: 'alice',
      password: 'password123',
      nickname: '爱丽丝',
    });

    const loggedIn = await api.login({ username: 'alice', password: 'password123' });
    expect(loggedIn.username).toBe('alice');
    const loginInit = fetchImpl.mock.calls[1]![1];
    expect(JSON.parse(String(loginInit?.body))).toEqual({
      username: 'alice',
      password: 'password123',
    });
  });

  it('注册未填昵称时不发送 nickname 字段', async () => {
    const fetchImpl = mockFetch(async () =>
      jsonResponse({ account: { username: 'bob', nickname: '牌友123456', createdAt: 'now' } }, 201),
    );
    const api = createAccountApi({ baseUrl: 'http://test.local', fetchImpl });
    await api.register({ username: 'bob', password: 'password123', nickname: '' });
    const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)) as Record<string, unknown>;
    expect('nickname' in body).toBe(false);
  });

  it('错误响应映射为中文 AccountApiError，网络失败映射 NETWORK_ERROR', async () => {
    const fetchImpl = mockFetch(async () =>
      jsonResponse({ error: { code: 'INVALID_CREDENTIALS', message: '用户名或密码错误' } }, 401),
    );
    const api = createAccountApi({ baseUrl: 'http://test.local', fetchImpl });
    await expect(api.login({ username: 'a', password: 'b' })).rejects.toMatchObject({
      name: 'AccountApiError',
      code: 'INVALID_CREDENTIALS',
      message: '用户名或密码错误',
      status: 401,
    });
    const networkApi = createAccountApi({
      baseUrl: 'http://test.local',
      fetchImpl: mockFetch(async () => {
        throw new TypeError('Failed to fetch');
      }),
    });
    await expect(networkApi.me()).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      message: '无法连接服务器，请检查网络后重试',
    });
    const badJsonApi = createAccountApi({
      baseUrl: 'http://test.local',
      fetchImpl: mockFetch(async () => new Response('<html>bad</html>', { status: 500 })),
    });
    await expect(badJsonApi.me()).rejects.toBeInstanceOf(AccountApiError);
  });

  it('me 未登录返回 null；改昵称/改密/删除/登出/战绩请求正确', async () => {
    const responses: Response[] = [
      jsonResponse({ error: { code: 'UNAUTHENTICATED', message: '请先登录' } }, 401),
      jsonResponse({ account: { username: 'alice', nickname: '新昵称', createdAt: 'now' } }),
      emptyResponse(204),
      emptyResponse(204),
      emptyResponse(204),
      jsonResponse({
        records: [{ id: 1 }],
        nextCursor: 'cursor-1',
        summary: { totalHands: 3, wins: 2, highestFan: 24, netScore: 12 },
      }),
      jsonResponse({
        record: { id: 1, roomCode: 'ABC234' },
      }),
      emptyResponse(204),
      emptyResponse(204),
    ];
    const fetchImpl = mockFetch(async () => responses.shift() ?? emptyResponse());
    const api = createAccountApi({ baseUrl: 'http://test.local', fetchImpl });
    expect(await api.me()).toBeNull();
    expect(await api.updateNickname('新昵称')).toMatchObject({ nickname: '新昵称' });
    await expect(
      api.changePassword({ currentPassword: 'a', newPassword: 'b' }),
    ).resolves.toBeUndefined();
    await expect(api.deleteAccount('password')).resolves.toBeUndefined();
    await expect(api.logout()).resolves.toBeUndefined();
    const page = await api.listRecords({ limit: 10, cursor: 'abc' });
    expect(page.summary).toEqual({ totalHands: 3, wins: 2, highestFan: 24, netScore: 12 });
    expect(page.nextCursor).toBe('cursor-1');
    expect(page.records).toEqual([{ id: 1 }]);
    expect(String(fetchImpl.mock.calls[5]![0])).toBe(
      'http://test.local/api/records?limit=10&cursor=abc',
    );
    expect(await api.getRecord(1)).toEqual({ id: 1, roomCode: 'ABC234' });
    await expect(api.clearRecords()).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls[6]![1]?.method).toBe('GET');
    expect(fetchImpl.mock.calls[7]![1]?.method).toBe('DELETE');
    expect(fetchImpl.mock.calls[7]![1]?.credentials).toBe('include');
  });

  it('战绩响应结构异常抛出 AccountApiError', async () => {
    const api = createAccountApi({
      baseUrl: 'http://test.local',
      fetchImpl: mockFetch(async () => jsonResponse({ records: [], summary: { totalHands: 'x' } })),
    });
    await expect(api.listRecords()).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('精简部署开关解析：false/0 关闭，缺省或其他值开启', () => {
    expect(parseAccountsEnabled(undefined)).toBe(true);
    expect(parseAccountsEnabled('true')).toBe(true);
    expect(parseAccountsEnabled('')).toBe(true);
    expect(parseAccountsEnabled('false')).toBe(false);
    expect(parseAccountsEnabled(' FALSE ')).toBe(false);
    expect(parseAccountsEnabled('0')).toBe(false);
  });
});

function validHandRecord() {
  return {
    round: 2,
    playedAt: '2026-12-18T12:00:00.000Z',
    ruleConfig: { minFan: 4, allowMultipleWinners: false, allowRobbingKong: false },
    dealerSeat: 0,
    settlement: {
      type: 'win',
      winner: {
        seat: 1,
        winType: 'discard',
        winningTile: 'm5',
        fromSeat: 0,
        fanItems: [{ id: 'mcr-1', name: '平和', fan: 2 }],
        totalFan: 4,
        basePoints: 8,
        scoreChanges: [-12, 28, -8, -8],
      },
      scoreChanges: [-12, 28, -8, -8],
      nextDealerSeat: 1,
    },
    seats: [
      { kind: 'human', name: '甲' },
      { kind: 'human', name: '乙' },
      { kind: 'bot', name: '人机3', difficulty: 'easy' },
      { kind: 'empty' },
    ],
    scores: [-12, 28, -8, -8],
  };
}

describe('本房对局历史解析（handHistory）', () => {
  it('解析合法 OnlineHandRecord 与 handHistoryJson', () => {
    const record = validHandRecord();
    expect(parseOnlineHandRecord(record)).toEqual(record);
    const list = parseHandHistoryJson(JSON.stringify([record]));
    expect(list).toHaveLength(1);
    expect(list[0]).toEqual(record);
    expect(parseHandHistoryJson('[]')).toEqual([]);
  });

  it('损坏 JSON/非数组/非法条目安全降级或跳过', () => {
    expect(parseHandHistoryJson('not-json')).toEqual([]);
    expect(parseHandHistoryJson('{}')).toEqual([]);
    expect(parseHandHistoryJson(undefined)).toEqual([]);
    expect(parseHandHistoryJson(123)).toEqual([]);
    const valid = validHandRecord();
    const badRule = {
      ...valid,
      ruleConfig: { minFan: 2, allowMultipleWinners: false, allowRobbingKong: true },
    };
    const badSettle = {
      ...valid,
      settlement: { ...valid.settlement, winner: { ...valid.settlement.winner, totalFan: 'x' } },
    };
    const badSeats = { ...valid, seats: valid.seats.slice(0, 3) };
    const badTime = { ...valid, playedAt: 'not-a-date' };
    expect(parseOnlineHandRecord(badRule)).toBeNull();
    expect(parseOnlineHandRecord(badSettle)).toBeNull();
    expect(parseOnlineHandRecord(badSeats)).toBeNull();
    expect(parseOnlineHandRecord(badTime)).toBeNull();
    expect(parseHandHistoryJson(JSON.stringify([badRule, valid, badSettle]))).toEqual([valid]);
  });

  it('支持流局记录解析', () => {
    const draw = {
      ...validHandRecord(),
      settlement: {
        type: 'draw',
        winner: null,
        scoreChanges: [0, 0, 0, 0],
        nextDealerSeat: 1,
      },
      scores: [0, 0, 0, 0],
    };
    expect(parseOnlineHandRecord(draw)).toEqual(draw);
    expect(
      parseOnlineHandRecord({
        ...draw,
        settlement: { ...draw.settlement, winner: { seat: 0 } },
      }),
    ).toBeNull();
  });
});
