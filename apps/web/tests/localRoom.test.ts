import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_RULE_CONFIG,
  TILE_KINDS,
  createGame,
  getPlayerView,
  type Action,
  type SeatIndex,
} from '@mahjong/core';
import { RoomRuleError, type RoomErrorCode } from '@mahjong/room';
import type { BotRequest, BotResponse } from '@mahjong/ai';
import {
  createLocalRoom,
  type LocalBotRunner,
  type LocalRoomOptions,
  type LocalRoomSession,
  type LocalRoomSnapshot,
} from '../src/local';
import { createDirectBotRunner } from '../src/local/directBotRunner';
import {
  createScriptedRunner,
  fillAllBots,
  firstLegalHumanAction,
  playHandToSettled,
  waitFor,
} from './testUtils';

const SNAPSHOT_KEYS = [
  'awaitingHuman',
  'hostSeat',
  'humanSeat',
  'nextDealerSeat',
  'playerView',
  'round',
  'ruleConfig',
  'seats',
  'status',
].sort();

function expectRoomError(fn: () => unknown, code: RoomErrorCode): void {
  try {
    fn();
    expect.unreachable(`应抛出 RoomRuleError(${code})`);
  } catch (error) {
    expect(error).toBeInstanceOf(RoomRuleError);
    expect((error as RoomRuleError).code).toBe(code);
  }
}

function createSession(overrides: Partial<LocalRoomOptions> = {}): LocalRoomSession {
  return createLocalRoom({
    storage: null,
    seedFactory: () => 20261217,
    botRunner: createDirectBotRunner(),
    ...overrides,
  });
}

function createPlayingSession(seed = 42): LocalRoomSession {
  const session = createSession({ seedFactory: () => seed });
  fillAllBots(session, 'easy');
  session.startGame();
  return session;
}

describe('本地房间大厅与座位', () => {
  it('创建本地房间：1 真人 + 3 空座，默认大厅快照与稳定引用', () => {
    const session = createSession();
    const snapshot = session.getSnapshot();

    expect(snapshot.status).toBe('lobby');
    expect(snapshot.hostSeat).toBe(0);
    expect(snapshot.humanSeat).toBe(0);
    expect(snapshot.seats).toEqual([
      { kind: 'human', name: '本地玩家' },
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
    ]);
    expect(snapshot.round).toBe(0);
    expect(snapshot.nextDealerSeat).toBe(0);
    expect(snapshot.playerView).toBeNull();
    expect(snapshot.awaitingHuman).toBe(false);
    expect(Object.keys(snapshot).sort()).toEqual(SNAPSHOT_KEYS);
    expect(session.getSnapshot()).toBe(snapshot);
    session.dispose();
  });

  it('可自选座位、补删人机并调整难度，换座后 hostSeat 跟随', () => {
    const session = createSession();

    session.selectSeat(2);
    let snapshot = session.getSnapshot();
    expect(snapshot.humanSeat).toBe(2);
    expect(snapshot.hostSeat).toBe(2);
    expect(snapshot.seats[0]).toEqual({ kind: 'empty' });
    expect(snapshot.seats[2]).toEqual({ kind: 'human', name: '本地玩家' });

    session.fillBot(0, 'easy');
    session.fillBot(1, 'normal');
    session.fillBot(3, 'easy');
    snapshot = session.getSnapshot();
    expect(snapshot.seats[0]).toEqual({
      kind: 'bot',
      botId: 'bot-0',
      name: '人机1',
      difficulty: 'easy',
    });
    expect(snapshot.seats[1]).toMatchObject({ kind: 'bot', difficulty: 'normal' });
    expect(snapshot.seats[3]).toMatchObject({ kind: 'bot', difficulty: 'easy' });

    session.setBotDifficulty(1, 'easy');
    expect(session.getSnapshot().seats[1]).toMatchObject({ difficulty: 'easy' });

    session.clearBot(1);
    expect(session.getSnapshot().seats[1]).toEqual({ kind: 'empty' });

    expectRoomError(() => session.fillBot(0, 'easy'), 'SEAT_TAKEN');
    expectRoomError(() => session.selectSeat(0), 'SEAT_TAKEN');
    session.dispose();
  });

  it('创建选项非法时按契约报错', () => {
    for (const badTimeout of [0, -1, 1.5, Number.NaN]) {
      expect(() => createLocalRoom({ botTimeoutMs: badTimeout })).toThrow(RangeError);
    }
    expectRoomError(() => createLocalRoom({ hostSeat: 9 as SeatIndex }), 'ILLEGAL_ACTION');
  });

  it('空座时不能开局；4 座全满可开局且首局庄家固定座位 0', async () => {
    const session = createLocalRoom({
      storage: null,
      hostSeat: 2,
      seedFactory: () => 77,
      botRunner: createDirectBotRunner(),
    });
    expectRoomError(() => session.startGame(), 'CANNOT_START');
    session.fillBot(0, 'easy');
    session.fillBot(1, 'easy');
    expectRoomError(() => session.startGame(), 'CANNOT_START');
    session.fillBot(3, 'easy');
    session.startGame();

    const playing = session.getSnapshot();
    expect(playing.status).toBe('playing');
    expect(playing.round).toBe(1);
    expect(playing.humanSeat).toBe(2);
    expect(playing.playerView).not.toBeNull();
    expect(playing.playerView?.seat).toBe(2);
    expect(playing.playerView?.dealerSeat, '首局庄家仍为座位 0').toBe(0);
    expect(playing.awaitingHuman).toBe(false);

    await waitFor(() => {
      const snapshot = session.getSnapshot();
      return snapshot.status === 'settled' || snapshot.awaitingHuman;
    });
    expect(['settled', 'playing']).toContain(session.getSnapshot().status);
    session.dispose();
  });

  it('playing 阶段锁定大厅、昵称与回大厅命令，settled 仍锁定大厅调整', async () => {
    const session = createPlayingSession(51);
    expectRoomError(() => session.selectSeat(1), 'INVALID_STATE');
    expectRoomError(() => session.fillBot(1, 'easy'), 'INVALID_STATE');
    expectRoomError(() => session.clearBot(1), 'INVALID_STATE');
    expectRoomError(() => session.setBotDifficulty(1, 'easy'), 'INVALID_STATE');
    expectRoomError(() => session.setNickname('新名'), 'INVALID_STATE');
    expectRoomError(() => session.startGame(), 'INVALID_STATE');
    expectRoomError(() => session.returnToLobby(), 'INVALID_STATE');

    await playHandToSettled(session);
    expect(session.getSnapshot().status).toBe('settled');
    expectRoomError(() => session.selectSeat(1), 'INVALID_STATE');
    expectRoomError(() => session.fillBot(1, 'easy'), 'INVALID_STATE');
    expectRoomError(() => session.setNickname('新名'), 'INVALID_STATE');
    expectRoomError(() => session.submitHumanAction({ type: 'selfHu' }), 'INVALID_STATE');
    session.dispose();
  });
});

describe('本地房间离线整局与多局', () => {
  it('非法真人动作抛 RoomRuleError 且不改变快照', () => {
    const session = createPlayingSession(42);
    const before = session.getSnapshot();
    const view = before.playerView!;
    const absentTile = TILE_KINDS.find(
      (tile) => tile !== view.drawnTile && !view.hand.includes(tile),
    );
    expect(absentTile).toBeDefined();
    expectRoomError(
      () => session.submitHumanAction({ type: 'discard', tile: absentTile! }),
      'ILLEGAL_ACTION',
    );
    expect(session.getSnapshot()).toBe(before);
    session.dispose();
  });

  it('离线完成整局、结算后回大厅，再开第二局并轮庄', async () => {
    const session = createPlayingSession(42);
    expect(session.getSnapshot().awaitingHuman, '真人首局坐庄应先等待真人操作').toBe(true);
    expect(session.getSnapshot().playerView?.legalActions.length).toBeGreaterThan(0);

    await playHandToSettled(session);
    const settled = session.getSnapshot();
    expect(settled.status).toBe('settled');
    expect(settled.awaitingHuman).toBe(false);
    expect(settled.round).toBe(1);
    expect(settled.playerView).not.toBeNull();
    expect(settled.playerView?.settlement).not.toBeNull();
    expect(settled.playerView?.revealedHands).not.toBeNull();
    expect(settled.playerView?.scores.reduce((sum, score) => sum + score, 0)).toBe(0);
    expect(settled.nextDealerSeat).toBe(1);

    session.returnToLobby();
    const lobby = session.getSnapshot();
    expect(lobby.status).toBe('lobby');
    expect(lobby.round).toBe(1);
    expect(lobby.nextDealerSeat).toBe(1);
    expect(lobby.seats.every((seat) => seat.kind !== 'empty')).toBe(true);
    expect(lobby.playerView).toBeNull();

    session.setNickname('第二局玩家');
    expect(session.getSnapshot().seats[0]).toEqual({ kind: 'human', name: '第二局玩家' });

    session.startGame();
    const playingSecond = session.getSnapshot();
    expect(playingSecond.status).toBe('playing');
    expect(playingSecond.round).toBe(2);
    expect(playingSecond.playerView?.dealerSeat, '第二局庄家应为上一局 nextDealerSeat').toBe(1);

    await playHandToSettled(session);
    const settledSecond = session.getSnapshot();
    expect(settledSecond.status).toBe('settled');
    expect(settledSecond.round).toBe(2);
    expect(settledSecond.nextDealerSeat).toBe(2);
    session.dispose();
  });

  it('固定种子与相同真人动作序列可确定性重放整局', async () => {
    async function runOnce(): Promise<string> {
      const session = createSession({ seedFactory: () => 99 });
      fillAllBots(session, 'easy');
      session.startGame();
      await playHandToSettled(session);
      const finalSnapshot = JSON.stringify(session.getSnapshot());
      session.dispose();
      return finalSnapshot;
    }

    const first = await runOnce();
    const second = await runOnce();
    expect(second, '相同种子与操作应得到相同终局快照').toBe(first);
  });

  it('normal 人机与默认执行器可完成整局并结算', async () => {
    const session = createLocalRoom({
      storage: null,
      seedFactory: () => 11,
    });
    fillAllBots(session, 'normal');
    session.startGame();
    await playHandToSettled(session);
    const settled = session.getSnapshot();
    expect(settled.status).toBe('settled');
    expect(settled.playerView?.settlement).not.toBeNull();
    expect(settled.playerView?.settlement?.winner?.totalFan ?? 8).toBeGreaterThanOrEqual(8);
    session.dispose();
  });

  it('hard 人机与默认执行器可完成整局并结算', async () => {
    const session = createLocalRoom({
      storage: null,
      seedFactory: () => 11,
      botTimeoutMs: 5000,
    });
    fillAllBots(session, 'hard');
    expect(session.getSnapshot().seats[1]).toMatchObject({ kind: 'bot', difficulty: 'hard' });
    session.startGame();
    await playHandToSettled(session, undefined, 30000);
    const settled = session.getSnapshot();
    expect(settled.status).toBe('settled');
    expect(settled.playerView?.settlement).not.toBeNull();
    session.dispose();
  }, 20_000);

  it('playing 快照只暴露真人 PlayerView，不含内部状态与隐藏字段', () => {
    const session = createSession({ seedFactory: () => 123 });
    fillAllBots(session, 'easy');
    session.startGame();
    const snapshot = session.getSnapshot();
    const expectedView = getPlayerView(createGame(DEFAULT_RULE_CONFIG, 123, 0), 0);

    expect(snapshot.playerView).toEqual(expectedView);
    expect(Object.keys(snapshot).sort()).toEqual(SNAPSHOT_KEYS);
    expect(JSON.stringify(snapshot)).not.toMatch(/"game"\s*:/);
    expect(JSON.stringify(snapshot)).not.toMatch(/"seed"\s*:/);
    expect(JSON.stringify(snapshot)).not.toMatch(/"wall"\s*:/);
    expect(JSON.stringify(snapshot)).not.toMatch(/"rngState"\s*:/);
    expect(JSON.stringify(snapshot)).not.toMatch(/"pendingClaims"\s*:/);
    expect(JSON.stringify(snapshot)).not.toContain('playerId');
    expect(snapshot.seats.every((seat) => !('playerId' in seat) && !('connected' in seat))).toBe(
      true,
    );
    session.dispose();
  });

  it('订阅只在变化后收到新快照，取消订阅后不再通知', () => {
    const session = createSession();
    const initial = session.getSnapshot();
    const received: LocalRoomSnapshot[] = [];
    const unsubscribe = session.subscribe((snapshot) => received.push(snapshot));
    expect(received).toEqual([]);
    expect(session.getSnapshot()).toBe(initial);

    session.selectSeat(1);
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(session.getSnapshot());
    expect(received[0]).not.toBe(initial);

    unsubscribe();
    session.selectSeat(0);
    expect(received).toHaveLength(1);
    expect(session.getSnapshot().humanSeat).toBe(0);
    session.dispose();
  });
});

describe('人机调度、容错与销毁', () => {
  it('真人回合不会自动出牌，也不会在真人行动前请求人机', async () => {
    const runner = createScriptedRunner((request) => ({
      requestId: request.requestId,
      error: '不应被调用',
    }));
    const session = createSession({ botRunner: runner });
    fillAllBots(session, 'easy');
    session.startGame();
    const before = session.getSnapshot();
    expect(before.awaitingHuman).toBe(true);

    await new Promise<void>((resolve) => setTimeout(resolve, 30));
    expect(runner.requests).toEqual([]);
    expect(session.getSnapshot()).toBe(before);
    session.dispose();
  });

  it('人机请求只包含 PlayerView/合法动作，并按设置超时传给 runner', async () => {
    const runner = createScriptedRunner(() => {
      throw new Error('模拟 runner 异常');
    });
    const session = createSession({ botRunner: runner, botTimeoutMs: 25 });
    fillAllBots(session, 'normal');
    session.startGame();
    const initial = session.getSnapshot().playerView!;
    session.submitHumanAction(firstLegalHumanAction(initial));

    await waitFor(() => runner.requests.length > 0);
    const request = runner.requests[0]!;
    expect(Object.keys(request).sort()).toEqual([
      'deadlineMs',
      'difficulty',
      'legalActions',
      'minFan',
      'requestId',
      'seed',
      'view',
    ]);
    expect(request.deadlineMs).toBe(300);
    expect(request.minFan).toBe(8);
    expect(request.difficulty).toBe('normal');
    expect(runner.timeouts[0]).toBe(25);
    expect(request.view.seat).not.toBe(0);
    expect(request.view).not.toHaveProperty('game');
    expect(request.view).not.toHaveProperty('hands');
    expect(request.view).not.toHaveProperty('wall');
    expect(request.view).not.toHaveProperty('seed');
    expect(request.view).not.toHaveProperty('pendingClaims');
    expect(request.legalActions).toEqual(request.view.legalActions);

    await waitFor(() => {
      const snapshot = session.getSnapshot();
      return snapshot.awaitingHuman || snapshot.status === 'settled';
    });
    session.dispose();
    expect(runner.disposed).toBe(true);
  });

  it('runner 抛异常/返回 error/返回非法动作时走 fallback 并继续牌局', async () => {
    let mode = 0;
    const runner = createScriptedRunner((request): BotResponse => {
      mode += 1;
      if (mode === 1) throw new Error('模拟异常');
      if (mode === 2) return { requestId: request.requestId, error: '模拟错误' };
      const absentTile = TILE_KINDS.find(
        (tile) => tile !== request.view.drawnTile && !request.view.hand.includes(tile),
      );
      if (absentTile === undefined) throw new Error('找不到不在手牌中的牌');
      return {
        requestId: request.requestId,
        action: { type: 'discard', tile: absentTile },
      };
    });
    const session = createSession({ seedFactory: () => 314, botRunner: runner });
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session);
    const settled = session.getSnapshot();
    expect(settled.status).toBe('settled');
    expect(runner.requests.length).toBeGreaterThan(0);
    session.dispose();
  });

  it('等待人机响应期间真人合法响应会使旧请求过期并重新决策', async () => {
    const direct = createDirectBotRunner();
    let session: LocalRoomSession | null = null;
    let heldRequest: BotRequest | null = null;
    let releaseHeld: (() => void) | null = null;
    const requests: BotRequest[] = [];
    const runner: LocalBotRunner = {
      request(request, timeoutMs): Promise<BotResponse> {
        requests.push(request);
        const snapshot = session?.getSnapshot();
        if (
          heldRequest === null &&
          snapshot?.status === 'playing' &&
          snapshot.awaitingHuman &&
          snapshot.playerView?.phase === 'claim'
        ) {
          heldRequest = request;
          return new Promise<BotResponse>((resolve) => {
            releaseHeld = () => resolve({ requestId: request.requestId, error: '过期响应' });
          });
        }
        return direct.request(request, timeoutMs);
      },
      dispose(): void {
        direct.dispose();
      },
    };
    session = createLocalRoom({
      storage: null,
      seedFactory: () => 3,
      botRunner: runner,
    });
    fillAllBots(session, 'easy');
    session.startGame();

    const deadline = Date.now() + 5000;
    while (heldRequest === null && Date.now() < deadline) {
      const snapshot = session.getSnapshot();
      if (snapshot.status !== 'playing') break;
      if (snapshot.awaitingHuman && snapshot.playerView) {
        session.submitHumanAction(firstLegalHumanAction(snapshot.playerView));
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    expect(heldRequest, 'seed 3 应出现真人与人机同时可响应的响应窗口').not.toBeNull();
    const held: BotRequest = heldRequest!;
    const during = session.getSnapshot();
    expect(during.playerView?.phase).toBe('claim');
    expect(during.awaitingHuman).toBe(true);
    const countAtHold = requests.length;
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(requests, '同一时刻只应有一个在途人机请求').toHaveLength(countAtHold);
    const passAction = during.playerView?.legalActions.find(
      (action) => action.type === 'claim' && action.claim.kind === 'pass',
    );
    expect(passAction).toBeDefined();

    session.submitHumanAction(passAction!);
    const afterHuman = session.getSnapshot();
    expect(afterHuman).not.toBe(during);
    expect(afterHuman.awaitingHuman).toBe(false);

    releaseHeld!();
    await waitFor(
      () =>
        requests.some(
          (request) => request.requestId !== held.requestId && request.view.seat === held.view.seat,
        ),
      10000,
      '人机应重新发起新 requestId 的决策',
    );
    const reissued = requests.find(
      (request) => request.requestId !== held.requestId && request.view.seat === held.view.seat,
    )!;
    expect(reissued.requestId).not.toBe(held.requestId);
    await waitFor(() => {
      const snapshot = session!.getSnapshot();
      return snapshot.awaitingHuman || snapshot.status === 'settled';
    });
    session.dispose();
  });

  it('人机行动前按设定区间随机延迟（FR-16），销毁时取消等待', async () => {
    vi.useFakeTimers();
    try {
      const runner = createScriptedRunner((request) => ({
        requestId: request.requestId,
        action: request.legalActions[0]!,
      }));
      const session = createSession({
        seedFactory: () => 42,
        botRunner: runner,
        botDelayMinMs: 1000,
        botDelayMaxMs: 10000,
        botDelayRandom: () => 0,
      });
      fillAllBots(session, 'easy');
      session.startGame();
      session.submitHumanAction(firstLegalHumanAction(session.getSnapshot().playerView!));
      expect(runner.requests).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(999);
      expect(runner.requests).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(runner.requests.length).toBeGreaterThan(0);
      session.dispose();

      const disposedRunner = createScriptedRunner((request) => ({
        requestId: request.requestId,
        action: request.legalActions[0]!,
      }));
      const disposedSession = createSession({
        seedFactory: () => 43,
        botRunner: disposedRunner,
        botDelayMinMs: 500,
        botDelayMaxMs: 500,
        botDelayRandom: () => 0,
      });
      fillAllBots(disposedSession, 'easy');
      disposedSession.startGame();
      disposedSession.submitHumanAction(
        firstLegalHumanAction(disposedSession.getSnapshot().playerView!),
      );
      disposedSession.dispose();
      await vi.advanceTimersByTimeAsync(5000);
      expect(disposedRunner.requests).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('人机延迟选项非法时抛 RangeError，测试模式默认 0 延迟', () => {
    expect(() => createLocalRoom({ storage: null, botDelayMinMs: -1 })).toThrow(RangeError);
    expect(() =>
      createLocalRoom({ storage: null, botDelayMinMs: 200, botDelayMaxMs: 100 }),
    ).toThrow(RangeError);
    const session = createPlayingSession(42);
    const snapshot = session.getSnapshot();
    expect(snapshot.status).toBe('playing');
    session.dispose();
  });

  it('销毁后在途人机响应被忽略且不通知，后续命令抛 INVALID_STATE', async () => {
    let releasePending: () => void = () => {};
    let pendingCreated = false;
    const runner: LocalBotRunner = {
      request(request) {
        return new Promise<BotResponse>((resolve) => {
          pendingCreated = true;
          releasePending = () =>
            resolve({
              requestId: request.requestId,
              action: { type: 'selfHu' },
            });
        });
      },
      dispose(): void {},
    };
    const session = createSession({ seedFactory: () => 8, botRunner: runner });
    fillAllBots(session, 'easy');
    session.startGame();
    session.submitHumanAction(firstLegalHumanAction(session.getSnapshot().playerView!));
    await waitFor(() => pendingCreated);
    const before = session.getSnapshot();
    let notifications = 0;
    session.subscribe(() => {
      notifications += 1;
    });

    session.dispose();
    session.dispose();
    expect(notifications).toBe(0);
    releasePending();
    await Promise.resolve();
    await Promise.resolve();
    expect(session.getSnapshot()).toBe(before);
    expect(notifications).toBe(0);

    expectRoomError(() => session.selectSeat(1), 'INVALID_STATE');
    expectRoomError(() => session.fillBot(0, 'easy'), 'INVALID_STATE');
    expectRoomError(() => session.setNickname('新名'), 'INVALID_STATE');
    expectRoomError(() => session.startGame(), 'INVALID_STATE');
    expectRoomError(() => session.submitHumanAction({ type: 'selfHu' } as Action), 'INVALID_STATE');
    expectRoomError(() => session.returnToLobby(), 'INVALID_STATE');
    const unsubscribe = session.subscribe(() => {
      notifications += 1;
    });
    unsubscribe();
    expect(notifications).toBe(0);
  });
});
