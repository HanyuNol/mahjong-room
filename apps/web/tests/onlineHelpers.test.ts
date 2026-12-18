import { describe, expect, it, vi } from 'vitest';
import type { PlayerView } from '@mahjong/core';
import { OnlineCommandError, mapJoinError, mapRequestError } from '../src/online/errors';
import {
  RESUME_STORAGE_KEY,
  clearResumeSession,
  readResumeSession,
  saveResumeSession,
  type ResumeStorageLike,
} from '../src/online/resumeStorage';
import { computeReconnectDelay } from '../src/online/session';
import { buildShareLink, readRoomCodeFromSearch } from '../src/online/url';
import type { RoomViewSnapshot, UiPublicSeats } from '../src/ui/types';
import { getTableStatus } from '../src/ui/viewModel';

describe('联机 URL 辅助', () => {
  it('解析并规范化 ?room= 查询参数，非法值返回 null', () => {
    expect(readRoomCodeFromSearch('?room=abc234')).toBe('ABC234');
    expect(readRoomCodeFromSearch('?foo=1&room=hjk234')).toBe('HJK234');
    expect(readRoomCodeFromSearch('')).toBeNull();
    expect(readRoomCodeFromSearch('?room=bad')).toBeNull();
    expect(readRoomCodeFromSearch('?room=ABCDE0')).toBeNull();
  });

  it('生成分享链接', () => {
    expect(buildShareLink('ABC234', 'https://mahjong.example')).toBe(
      'https://mahjong.example/?room=ABC234',
    );
  });
});

describe('联机错误映射', () => {
  it('服务端中文错误保留消息并推断错误码', () => {
    expect(mapJoinError(new Error('房间内已有同名玩家'))).toMatchObject({
      code: 'NAME_TAKEN',
      message: '房间内已有同名玩家',
    });
    expect(mapJoinError(new Error('房间已满，没有空座'))).toMatchObject({
      code: 'ROOM_FULL',
    });
    expect(mapJoinError(new Error('牌局已开始或已结算，无法加入'))).toMatchObject({
      code: 'ROOM_IN_PROGRESS',
    });
    expect(mapJoinError(new Error('客户端协议版本不兼容，请刷新页面'))).toMatchObject({
      code: 'PROTOCOL_VERSION_MISMATCH',
    });
  });

  it('SDK 英文连接错误映射为中文', () => {
    expect(mapJoinError(new Error('room "ABC234" not found'))).toMatchObject({
      code: 'ROOM_NOT_FOUND',
      message: '房间不存在或已关闭',
    });
    expect(mapJoinError(new Error('room "ABC234" is locked'))).toMatchObject({
      code: 'ROOM_FULL',
    });
    expect(mapJoinError(new Error('socket hang up'))).toMatchObject({
      code: 'CONNECTION_ERROR',
    });
    expect(mapJoinError(null)).toBeInstanceOf(OnlineCommandError);
  });

  it('离线/网络不可用错误映射为中文提示', () => {
    expect(mapJoinError(new Error('Failed to fetch'))).toMatchObject({
      code: 'CONNECTION_ERROR',
      message: '无法连接服务器：当前离线或网络不可用，请检查网络后重试',
    });
    expect(mapRequestError(new Error('TypeError: Failed to fetch'))).toMatchObject({
      code: 'CONNECTION_ERROR',
      message: '网络不可用，请检查网络后重试',
    });
  });

  it('命令请求错误映射超时与连接断开', () => {
    expect(mapRequestError(new Error('request "command" timed out after 8000ms'))).toMatchObject({
      code: 'REQUEST_TIMEOUT',
      message: '请求超时，请重试',
    });
    expect(
      mapRequestError(new Error('cannot send request "command": connection is not open.')),
    ).toMatchObject({
      code: 'CONNECTION_ERROR',
      message: '与房间的连接已断开',
    });
    const original = new OnlineCommandError('NOT_HOST', '只有房主可以执行该操作');
    expect(mapRequestError(original)).toBe(original);
  });

  it('重连过期错误映射为 RECONNECT_EXPIRED', () => {
    expect(mapJoinError(new Error('重连已过期或令牌无效，请重新加入房间'))).toMatchObject({
      code: 'RECONNECT_EXPIRED',
      message: '重连已过期或令牌无效，请重新加入房间',
    });
    expect(mapRequestError(new Error('重连已过期或令牌无效，请重新加入房间'))).toMatchObject({
      code: 'RECONNECT_EXPIRED',
    });
  });
});

function createMemoryStorage(): ResumeStorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
    removeItem: (key) => {
      data.delete(key);
    },
  };
}

describe('联机重连记录存储（resumeStorage）', () => {
  it('读写/规范化/清理并忽略损坏内容', () => {
    const storage = createMemoryStorage();
    expect(readResumeSession(storage)).toBeNull();
    saveResumeSession({ roomCode: 'abc234', reconnectToken: 'tok-123' }, storage);
    expect(storage.data.get(RESUME_STORAGE_KEY)).toBe(
      JSON.stringify({ roomCode: 'ABC234', reconnectToken: 'tok-123' }),
    );
    expect(readResumeSession(storage)).toEqual({
      roomCode: 'ABC234',
      reconnectToken: 'tok-123',
    });
    clearResumeSession(storage);
    expect(readResumeSession(storage)).toBeNull();

    for (const raw of [
      'not-json',
      'null',
      '{}',
      JSON.stringify({ roomCode: 'BAD', reconnectToken: 'tok' }),
      JSON.stringify({ roomCode: 'ABC234', reconnectToken: '' }),
      JSON.stringify({ roomCode: 'ABC234', reconnectToken: 123 }),
    ]) {
      storage.data.set(RESUME_STORAGE_KEY, raw);
      expect(readResumeSession(storage)).toBeNull();
    }
  });

  it('默认存取 localStorage，兼容读取并迁移旧 sessionStorage 记录', () => {
    const local = createMemoryStorage();
    const legacy = createMemoryStorage();
    vi.stubGlobal('localStorage', local);
    vi.stubGlobal('sessionStorage', legacy);
    try {
      saveResumeSession({ roomCode: 'abc234', reconnectToken: 'tok-local' });
      expect(local.data.get(RESUME_STORAGE_KEY)).toBe(
        JSON.stringify({ roomCode: 'ABC234', reconnectToken: 'tok-local' }),
      );
      clearResumeSession();
      expect(local.data.has(RESUME_STORAGE_KEY)).toBe(false);

      legacy.data.set(
        RESUME_STORAGE_KEY,
        JSON.stringify({ roomCode: 'HJK234', reconnectToken: 'tok-legacy' }),
      );
      expect(readResumeSession()).toEqual({
        roomCode: 'HJK234',
        reconnectToken: 'tok-legacy',
      });
      expect(local.data.get(RESUME_STORAGE_KEY)).toBe(
        JSON.stringify({ roomCode: 'HJK234', reconnectToken: 'tok-legacy' }),
      );
      expect(legacy.data.has(RESUME_STORAGE_KEY)).toBe(false);

      clearResumeSession();
      expect(local.data.has(RESUME_STORAGE_KEY)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('存储不可用或抛异常时安全降级；无 removeItem 时也能清理', () => {
    expect(readResumeSession(null)).toBeNull();
    expect(() =>
      saveResumeSession({ roomCode: 'ABC234', reconnectToken: 'tok' }, null),
    ).not.toThrow();
    expect(() => clearResumeSession(null)).not.toThrow();

    const broken: ResumeStorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readResumeSession(broken)).toBeNull();
    expect(() =>
      saveResumeSession({ roomCode: 'ABC234', reconnectToken: 'tok' }, broken),
    ).not.toThrow();
    expect(() => clearResumeSession(broken)).not.toThrow();

    const noRemove = new Map<string, string>();
    const storage: ResumeStorageLike = {
      getItem: (key) => noRemove.get(key) ?? null,
      setItem: (key, value) => {
        noRemove.set(key, value);
      },
    };
    saveResumeSession({ roomCode: 'HJK234', reconnectToken: 'tok-9' }, storage);
    clearResumeSession(storage);
    expect(readResumeSession(storage)).toBeNull();
  });
});

describe('客户端重连退避', () => {
  it('0.5s 起指数退避封顶 4s', () => {
    expect([0, 1, 2, 3, 4, 9].map(computeReconnectDelay)).toEqual([
      500, 1000, 2000, 4000, 4000, 4000,
    ]);
    expect(computeReconnectDelay(-1)).toBe(500);
  });
});

describe('牌桌离线等待文案', () => {
  function snapshotFor(seats: UiPublicSeats, currentSeat: 0 | 1 | 2 | 3): RoomViewSnapshot {
    const view: PlayerView = {
      seat: 0,
      dealerSeat: 0,
      roundWind: 'east',
      seatWind: 'east',
      hand: [],
      drawnTile: null,
      flowers: [[], [], [], []],
      melds: [[], [], [], []],
      discards: [],
      wallRemaining: 80,
      scores: [0, 0, 0, 0],
      currentSeat,
      phase: 'discard',
      legalActions: [],
      end: null,
      settlement: null,
      revealedHands: null,
    };
    return {
      status: 'playing',
      hostSeat: 0,
      humanSeat: 0,
      seats,
      round: 1,
      nextDealerSeat: 0,
      ruleConfig: { minFan: 8, allowMultipleWinners: false, allowRobbingKong: true },
      playerView: view,
      awaitingHuman: false,
    };
  }

  it('当前行动座位是离线真人时显示等待重连', () => {
    const seats: UiPublicSeats = [
      { kind: 'human', name: '甲', connected: true },
      { kind: 'human', name: '乙', connected: false },
      { kind: 'bot', name: '电脑一', difficulty: 'easy' },
      { kind: 'bot', name: '电脑二', difficulty: 'normal' },
    ];
    expect(getTableStatus(snapshotFor(seats, 1))).toEqual({
      text: '等待 座位 2 重连…',
      tone: 'waiting',
    });
    const onlineSeats: UiPublicSeats = [
      seats[0]!,
      { kind: 'human', name: '乙', connected: true },
      seats[2]!,
      seats[3]!,
    ];
    expect(getTableStatus(snapshotFor(onlineSeats, 1))).toEqual({
      text: '等待行动',
      tone: 'waiting',
    });
    expect(getTableStatus(snapshotFor(seats, 2))).toEqual({
      text: '人机行动中…',
      tone: 'bot',
    });
  });
});
