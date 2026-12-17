import { describe, expect, it } from 'vitest';
import { RoomRuleError, type RoomErrorCode } from '@mahjong/room';
import {
  clearLocalMatchRecords,
  createLocalRoom,
  listLocalMatchRecords,
  type LocalMatchRecord,
  type LocalStorageLike,
} from '../src/local';
import {
  MATCH_RECORDS_STORAGE_KEY,
  MAX_LOCAL_MATCH_RECORDS,
  NICKNAME_STORAGE_KEY,
} from '../src/local/constants';
import { createDirectBotRunner } from '../src/local/directBotRunner';
import { appendLocalMatchRecord } from '../src/local/records';
import { createRuntimeSeed } from '../src/local/seed';
import {
  createMemoryStorage,
  fillAllBots,
  playHandToSettled,
  type MemoryStorage,
} from './testUtils';

function expectRoomError(fn: () => unknown, code: RoomErrorCode): void {
  try {
    fn();
    expect.unreachable(`应抛出 RoomRuleError(${code})`);
  } catch (error) {
    expect(error).toBeInstanceOf(RoomRuleError);
    expect((error as RoomRuleError).code).toBe(code);
  }
}

function makeDrawRecord(round: number): LocalMatchRecord {
  return {
    playedAt: '2026-12-17T12:00:00.000Z',
    round,
    humanSeat: 0,
    seats: [
      { kind: 'human', name: '我' },
      { kind: 'bot', botId: 'bot-1', name: '人机2', difficulty: 'easy' },
      { kind: 'bot', botId: 'bot-2', name: '人机3', difficulty: 'normal' },
      { kind: 'bot', botId: 'bot-3', name: '人机4', difficulty: 'easy' },
    ],
    settlement: {
      type: 'draw',
      winner: null,
      scoreChanges: [0, 0, 0, 0],
      nextDealerSeat: 1,
    },
    scores: [0, 0, 0, 0],
  };
}

describe('本地昵称记忆', () => {
  it('默认种子工厂生成 uint32，存储键符合规格', () => {
    expect(NICKNAME_STORAGE_KEY).toBe('mahjong.local.nickname');
    expect(MATCH_RECORDS_STORAGE_KEY).toBe('mahjong.local.matchRecords');
    for (let index = 0; index < 5; index += 1) {
      const seed = createRuntimeSeed();
      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThanOrEqual(0xffffffff);
    }
  });

  it('创建时读取本机有效昵称，缺失/非法/读取失败回退默认', () => {
    const valid = createMemoryStorage({ [NICKNAME_STORAGE_KEY]: '  阿明  ' });
    const sessionWithName = createLocalRoom({
      storage: valid,
      botRunner: createDirectBotRunner(),
    });
    expect(sessionWithName.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '阿明' });
    sessionWithName.dispose();

    const empty = createMemoryStorage();
    const sessionDefault = createLocalRoom({
      storage: empty,
      botRunner: createDirectBotRunner(),
    });
    expect(sessionDefault.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '本地玩家' });
    sessionDefault.dispose();

    for (const bad of ['', '   ', '一'.repeat(17), '坏\u0001名']) {
      const sessionBad = createLocalRoom({
        storage: createMemoryStorage({ [NICKNAME_STORAGE_KEY]: bad }),
        botRunner: createDirectBotRunner(),
      });
      expect(sessionBad.getSnapshot().seats[0]).toEqual({
        kind: 'human',
        name: '本地玩家',
      });
      sessionBad.dispose();
    }

    const throwingRead: LocalStorageLike = {
      getItem(): string | null {
        throw new Error('读取失败');
      },
      setItem(): void {},
    };
    const sessionThrow = createLocalRoom({
      storage: throwingRead,
      botRunner: createDirectBotRunner(),
    });
    expect(sessionThrow.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '本地玩家' });
    sessionThrow.dispose();
  });

  it('setNickname 校验并写入本机，新会话可读回', () => {
    const storage = createMemoryStorage();
    const session = createLocalRoom({
      storage,
      botRunner: createDirectBotRunner(),
    });
    session.setNickname('  小红  ');
    expect(session.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '小红' });
    expect(storage.data.get(NICKNAME_STORAGE_KEY)).toBe('小红');

    expectRoomError(() => session.setNickname('   '), 'INVALID_NAME');
    expectRoomError(() => session.setNickname('一'.repeat(17)), 'INVALID_NAME');
    expectRoomError(() => session.setNickname('坏\u0001名'), 'INVALID_NAME');
    expect(storage.data.get(NICKNAME_STORAGE_KEY)).toBe('小红');
    expect(session.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '小红' });

    session.setNickname('小红');
    expect(session.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '小红' });
    session.dispose();

    const nextSession = createLocalRoom({
      storage,
      botRunner: createDirectBotRunner(),
    });
    expect(nextSession.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '小红' });
    nextSession.dispose();
  });

  it('写入存储失败时昵称仍可在本次会话修改', () => {
    const storage: LocalStorageLike = {
      getItem(): string | null {
        return null;
      },
      setItem(): void {
        throw new Error('配额已满');
      },
    };
    const session = createLocalRoom({
      storage,
      botRunner: createDirectBotRunner(),
    });
    expect(() => session.setNickname('离线昵称')).not.toThrow();
    expect(session.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '离线昵称' });
    session.dispose();
  });
});

describe('本地对局记录摘要存储', () => {
  it('追加/读取/清空、最多保留最近 50 条并返回最新在前深拷贝', () => {
    const storage = createMemoryStorage();
    for (let round = 1; round <= 55; round += 1) {
      appendLocalMatchRecord(makeDrawRecord(round), storage);
    }
    const records = listLocalMatchRecords(storage);
    expect(records).toHaveLength(MAX_LOCAL_MATCH_RECORDS);
    expect(records[0]?.round, '最新记录应排在最前').toBe(55);
    expect(records[records.length - 1]?.round).toBe(6);

    const raw = JSON.parse(
      storage.data.get(MATCH_RECORDS_STORAGE_KEY) ?? '[]',
    ) as LocalMatchRecord[];
    expect(raw).toHaveLength(50);
    expect(raw[0]?.round).toBe(6);
    expect(raw[49]?.round).toBe(55);

    records[0]!.scores[0] = 999;
    expect(listLocalMatchRecords(storage)[0]?.scores[0], '返回副本不应污染存储').toBe(0);

    clearLocalMatchRecords(storage);
    expect(listLocalMatchRecords(storage)).toEqual([]);
  });

  it('损坏 JSON、非数组与非法条目按空/忽略非法处理', () => {
    const storage = createMemoryStorage();
    storage.setItem(MATCH_RECORDS_STORAGE_KEY, 'not-json');
    expect(listLocalMatchRecords(storage)).toEqual([]);

    storage.setItem(MATCH_RECORDS_STORAGE_KEY, '{}');
    expect(listLocalMatchRecords(storage)).toEqual([]);

    const valid = makeDrawRecord(2);
    storage.setItem(
      MATCH_RECORDS_STORAGE_KEY,
      JSON.stringify([
        valid,
        { ...makeDrawRecord(3), playedAt: 123 },
        { ...makeDrawRecord(4), seats: [] },
        { ...makeDrawRecord(5), settlement: { type: 'draw', winner: { seat: 0 } } },
      ]),
    );
    const records = listLocalMatchRecords(storage);
    expect(records).toHaveLength(1);
    expect(records[0]?.round).toBe(2);
  });

  it('storage 为 null 或读写抛异常时安全降级', () => {
    expect(listLocalMatchRecords(null)).toEqual([]);
    expect(() => appendLocalMatchRecord(makeDrawRecord(1), null)).not.toThrow();
    expect(() => clearLocalMatchRecords(null)).not.toThrow();

    const throwing: LocalStorageLike = {
      getItem(): string | null {
        throw new Error('读取失败');
      },
      setItem(): void {
        throw new Error('写入失败');
      },
    };
    expect(listLocalMatchRecords(throwing)).toEqual([]);
    expect(() => appendLocalMatchRecord(makeDrawRecord(1), throwing)).not.toThrow();
    expect(() => clearLocalMatchRecords(throwing)).not.toThrow();
  });

  it('每局结算自动保存恰好一条摘要，字段公开且不含隐藏信息', async () => {
    const storage: MemoryStorage = createMemoryStorage({
      [NICKNAME_STORAGE_KEY]: '复盘玩家',
    });
    const session = createLocalRoom({
      storage,
      now: () => Date.UTC(2026, 11, 17, 12, 0, 0),
      seedFactory: () => 42,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    expectRoomError(() => session.setNickname('开局后改名'), 'INVALID_STATE');

    await playHandToSettled(session);
    const settled = session.getSnapshot();
    expect(settled.status).toBe('settled');
    const afterSettle = listLocalMatchRecords(storage);
    expect(afterSettle).toHaveLength(1);
    const record = afterSettle[0]!;
    expect(Object.keys(record).sort()).toEqual([
      'humanSeat',
      'playedAt',
      'round',
      'ruleConfig',
      'scores',
      'seats',
      'settlement',
    ]);
    expect(record.ruleConfig).toEqual({
      minFan: 8,
      allowMultipleWinners: false,
      allowRobbingKong: true,
    });
    expect(record.playedAt).toBe('2026-12-17T12:00:00.000Z');
    expect(record.round).toBe(1);
    expect(record.humanSeat).toBe(0);
    expect(record.seats).toEqual(settled.seats);
    expect(record.seats[0]).toEqual({ kind: 'human', name: '复盘玩家' });
    expect(record.settlement).toEqual(settled.playerView?.settlement);
    expect(record.scores).toEqual(settled.playerView?.scores);
    const serialized = JSON.stringify(record);
    expect(serialized).not.toMatch(/"seed"\s*:/);
    expect(serialized).not.toMatch(/"wall"\s*:/);
    expect(serialized).not.toContain('revealedHands');
    expect(serialized).not.toContain('pendingClaims');
    expect(serialized).not.toContain('rngState');

    expect(session.getSnapshot()).toBe(settled);
    expect(listLocalMatchRecords(storage), '重复读取快照不应重复记录').toHaveLength(1);

    session.returnToLobby();
    expect(listLocalMatchRecords(storage)).toHaveLength(1);
    session.setNickname('第二局玩家');
    session.startGame();
    await playHandToSettled(session);
    const records = listLocalMatchRecords(storage);
    expect(records).toHaveLength(2);
    expect(records[0]?.round).toBe(2);
    expect(records[1]?.round).toBe(1);
    expect(records[0]?.seats[0]).toEqual({ kind: 'human', name: '第二局玩家' });

    clearLocalMatchRecords(storage);
    expect(listLocalMatchRecords(storage)).toEqual([]);
    session.dispose();
  });

  it('流局同样自动保存摘要', async () => {
    const storage = createMemoryStorage();
    const session = createLocalRoom({
      storage,
      now: () => Date.UTC(2026, 11, 17, 12, 0, 0),
      seedFactory: () => 3,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session);
    const settled = session.getSnapshot();
    expect(settled.playerView?.settlement?.type).toBe('draw');
    const records = listLocalMatchRecords(storage);
    expect(records).toHaveLength(1);
    expect(records[0]?.settlement.type).toBe('draw');
    expect(records[0]?.settlement.winner).toBeNull();
    expect(records[0]?.scores).toEqual([0, 0, 0, 0]);
    session.dispose();
  });

  it('记录写入失败不阻塞整局结算', async () => {
    const storage: LocalStorageLike = {
      getItem(): string | null {
        return null;
      },
      setItem(): void {
        throw new Error('存储不可用');
      },
    };
    const session = createLocalRoom({
      storage,
      now: () => Date.UTC(2026, 11, 17, 12, 0, 0),
      seedFactory: () => 7,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session);
    expect(session.getSnapshot().status).toBe('settled');
    expect(listLocalMatchRecords(storage)).toEqual([]);
    session.dispose();
  });
});
