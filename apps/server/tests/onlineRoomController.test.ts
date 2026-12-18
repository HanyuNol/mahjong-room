import { describe, expect, it } from 'vitest';
import { handleBotRequest, type BotRequest, type BotResponse } from '@mahjong/ai';
import type { Action, PlayerView, SeatIndex } from '@mahjong/core';
import type {
  ProtocolErrorCode,
  RoomCommand,
  RoomCommandAck,
  ServerEvent,
} from '@mahjong/protocol';
import {
  OnlineRoomController,
  type OnlineBotRunner,
  type OnlineRoomControllerOptions,
  type OnlineScheduler,
} from '../src/online/OnlineRoomController';
import type { CloudHandInput, CloudRecordStore } from '../src/account/stores';

async function flushMicrotasks(rounds = 30): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await Promise.resolve();
  }
}

class FakeScheduler implements OnlineScheduler {
  private readonly tasks = new Map<number, { callback: () => void; due: number }>();
  private nextId = 1;
  now = 0;

  setTimeout(callback: () => void, ms: number): unknown {
    const id = this.nextId;
    this.nextId += 1;
    this.tasks.set(id, { callback, due: this.now + Math.max(0, ms) });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') {
      this.tasks.delete(handle);
    }
  }

  get pendingCount(): number {
    return this.tasks.size;
  }

  private nextDue(): { id: number; callback: () => void; due: number } | null {
    let best: { id: number; callback: () => void; due: number } | null = null;
    for (const [id, task] of this.tasks) {
      if (task.due > this.now) continue;
      if (best === null || task.due < best.due || (task.due === best.due && id < best.id)) {
        best = { id, ...task };
      }
    }
    return best;
  }

  async advance(ms: number): Promise<void> {
    this.now += ms;
    for (let guard = 0; guard < 20_000; guard += 1) {
      await flushMicrotasks();
      const due = this.nextDue();
      if (due === null) {
        await flushMicrotasks();
        if (this.nextDue() === null) break;
        continue;
      }
      this.tasks.delete(due.id);
      due.callback();
    }
    await flushMicrotasks();
  }
}

let requestCounter = 0;

function makeController(overrides: Partial<OnlineRoomControllerOptions> = {}) {
  const scheduler =
    overrides.scheduler instanceof FakeScheduler ? overrides.scheduler : new FakeScheduler();
  const events: ServerEvent[] = [];
  let changeCount = 0;
  let playerCounter = 0;
  const controller = new OnlineRoomController({
    code: 'ABC234',
    seedFactory: () => 42,
    playerIdFactory: () => `player-${(playerCounter += 1)}`,
    scheduler,
    botRunner: { request: (request: BotRequest) => handleBotRequest(request) },
    botDelayMinMs: 0,
    botDelayMaxMs: 0,
    onChange: () => {
      changeCount += 1;
    },
    onEvent: (event) => events.push(event),
    ...overrides,
  });
  return {
    controller,
    scheduler,
    events,
    getChangeCount: () => changeCount,
    getPlayerCounter: () => playerCounter,
  };
}

function send(
  controller: OnlineRoomController,
  sessionId: string,
  command: RoomCommand | unknown,
  requestId = `req-${(requestCounter += 1)}`,
): RoomCommandAck {
  return controller.handleCommand(sessionId, { requestId, command });
}

function expectOk(ack: RoomCommandAck): asserts ack is Extract<RoomCommandAck, { ok: true }> {
  expect(ack.ok, JSON.stringify(ack)).toBe(true);
}

function expectError(ack: RoomCommandAck, code: ProtocolErrorCode): void {
  expect(ack.ok).toBe(false);
  if (!ack.ok) {
    expect(ack.error.code).toBe(code);
    expect(ack.error.message.length).toBeGreaterThan(0);
  }
}

function viewOf(controller: OnlineRoomController, seat: SeatIndex): PlayerView | null {
  return JSON.parse(controller.getViewJsonForSeat(seat)) as PlayerView | null;
}

function chooseSimple(actions: Action[]): Action {
  const hu = actions.find(
    (action) => action.type === 'selfHu' || (action.type === 'claim' && action.claim.kind === 'hu'),
  );
  if (hu) return hu;
  const pass = actions.find((action) => action.type === 'claim' && action.claim.kind === 'pass');
  if (pass) return pass;
  const discard = actions.find((action) => action.type === 'discard');
  if (discard) return discard;
  return actions[0]!;
}

async function driveHumans(
  controller: OnlineRoomController,
  scheduler: FakeScheduler,
  sessions: ReadonlyMap<SeatIndex, string>,
  maxSteps = 3000,
): Promise<void> {
  for (let step = 0; step < maxSteps; step += 1) {
    await scheduler.advance(0);
    const publicState = controller.getPublicState();
    if (publicState === null) throw new Error('房间尚未创建');
    if (publicState.status === 'settled') return;
    if (publicState.status !== 'playing') {
      throw new Error(`意外状态：${publicState.status}`);
    }
    let acted = false;
    for (const seat of [0, 1, 2, 3] as const) {
      const session = sessions.get(seat);
      if (session === undefined) continue;
      const view = viewOf(controller, seat);
      if (view === null || view.legalActions.length === 0) continue;
      const action = chooseSimple(view.legalActions);
      const ack = send(controller, session, {
        type: 'submitGameAction',
        action,
      });
      expectOk(ack);
      acted = true;
      break;
    }
    if (!acted) {
      await scheduler.advance(0);
    }
  }
  throw new Error('限定步数内未到达结算');
}

async function findClaimWindow(responseTimeoutMs = 1000) {
  for (let seed = 1; seed <= 120; seed += 1) {
    const { controller, scheduler, events } = makeController({
      seedFactory: () => seed,
      responseTimeoutMs,
    });
    const sessions = new Map<SeatIndex, string>([
      [0, 's0'],
      [1, 's1'],
      [2, 's2'],
      [3, 's3'],
    ]);
    controller.join('s0', '玩家一');
    controller.join('s1', '玩家二');
    controller.join('s2', '玩家三');
    controller.join('s3', '玩家四');
    expectOk(send(controller, 's0', { type: 'startGame' }));
    for (let step = 0; step < 80; step += 1) {
      await scheduler.advance(0);
      const publicState = controller.getPublicState();
      if (publicState === null || publicState.status !== 'playing') break;
      const claimant = ([0, 1, 2, 3] as const).find((seat) => {
        const view = viewOf(controller, seat);
        return view !== null && view.phase === 'claim' && view.legalActions.length > 0;
      });
      if (claimant !== undefined) {
        return { controller, scheduler, events, sessions, claimant, seed };
      }
      let acted = false;
      for (const seat of [0, 1, 2, 3] as const) {
        const view = viewOf(controller, seat);
        if (view === null || view.phase !== 'discard' || view.legalActions.length === 0) {
          continue;
        }
        const action = chooseSimple(view.legalActions);
        expectOk(send(controller, sessions.get(seat)!, { type: 'submitGameAction', action }));
        acted = true;
        break;
      }
      if (!acted) break;
    }
    controller.dispose();
  }
  throw new Error('未找到可用的响应窗口种子');
}

describe('OnlineRoomController 加入/房间状态/权限', () => {
  it('首次加入成为房主并创建房间，后续自动入最小空座；重复名/满座/进行中拒绝', () => {
    const { controller, scheduler, getPlayerCounter } = makeController();
    expect(controller.getPublicState()).toBeNull();
    expect(controller.join('s1', '甲')).toEqual({ seat: 0 });
    expect(controller.getPublicState()).toMatchObject({
      code: 'ABC234',
      status: 'lobby',
      hostSeat: 0,
      round: 0,
      nextDealerSeat: 0,
    });
    expect(controller.getPublicState()?.seats).toEqual([
      { kind: 'human', name: '甲', connected: true },
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
    ]);
    expect(controller.getSeatForSession('s1')).toBe(0);
    expect(getPlayerCounter()).toBe(1);

    expect(controller.join('s2', '乙')).toEqual({ seat: 1 });
    expect(() => controller.join('s3', '甲')).toThrowError(/同名/);
    expect(controller.join('s3', '丙')).toEqual({ seat: 2 });
    expect(controller.join('s4', '丁')).toEqual({ seat: 3 });
    expect(() => controller.join('s5', '戊')).toThrowError('房间已满，没有空座');
    expect(() => controller.previewJoin('戊')).toThrowError('房间已满，没有空座');

    // 4 真人 + 0 人机可开局；开局后加入被拒
    expectOk(send(controller, 's1', { type: 'startGame' }));
    expect(controller.getPublicState()?.status).toBe('playing');
    let joinError: unknown = null;
    try {
      controller.join('s5', '戊');
    } catch (error) {
      joinError = error;
    }
    expect(joinError).toMatchObject({ code: 'ROOM_IN_PROGRESS' });
    void scheduler;
    controller.dispose();
  });

  it('2 真人 + 2 人机与 3 真人 + 1 人机可开局，选座冲突原子拒绝且房主跟随换座', () => {
    const { controller } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    expectOk(send(controller, 's1', { type: 'selectSeat', seat: 2 }));
    expect(controller.getPublicState()?.hostSeat).toBe(2);
    expect(controller.getSeatForSession('s1')).toBe(2);
    expectError(send(controller, 's2', { type: 'selectSeat', seat: 2 }), 'SEAT_TAKEN');
    expectOk(send(controller, 's2', { type: 'selectSeat', seat: 0 }));

    expectOk(send(controller, 's1', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'normal' }));
    expect(controller.getPublicState()?.seats[1]).toEqual({
      kind: 'bot',
      name: '人机2',
      difficulty: 'easy',
    });
    expectOk(send(controller, 's1', { type: 'startGame' }));

    const second = makeController({ code: 'XYZ789' });
    second.controller.join('a', '甲');
    second.controller.join('b', '乙');
    second.controller.join('c', '丙');
    expectOk(send(second.controller, 'a', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(second.controller, 'a', { type: 'startGame' }));
    expect(second.controller.getPublicState()?.status).toBe('playing');
    controller.dispose();
    second.controller.dispose();
  });

  it('非房主无法管理房间；房主可补删/调难度/改名/转让房主', () => {
    const { controller } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');

    expectError(
      send(controller, 's2', { type: 'fillBot', seat: 2, difficulty: 'easy' }),
      'NOT_HOST',
    );
    expectError(send(controller, 's2', { type: 'clearBot', seat: 2 }), 'NOT_HOST');
    expectError(
      send(controller, 's2', { type: 'setBotDifficulty', seat: 2, difficulty: 'normal' }),
      'NOT_HOST',
    );
    expectError(send(controller, 's2', { type: 'startGame' }), 'NOT_HOST');
    expectError(send(controller, 's2', { type: 'transferHost', seat: 0 }), 'NOT_HOST');
    expectError(send(controller, 's2', { type: 'returnToLobby' }), 'INVALID_STATE');

    expectOk(send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'setBotDifficulty', seat: 2, difficulty: 'normal' }));
    expect(controller.getPublicState()?.seats[2]).toMatchObject({ difficulty: 'normal' });
    expectOk(send(controller, 's1', { type: 'clearBot', seat: 3 }));
    expect(controller.getPublicState()?.seats[3]).toEqual({ kind: 'empty' });
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));

    expectOk(send(controller, 's2', { type: 'renameHuman', name: '乙改' }));
    expect(controller.getPublicState()?.seats[1]).toMatchObject({ name: '乙改' });
    expectError(send(controller, 's2', { type: 'renameHuman', name: '甲' }), 'NAME_TAKEN');
    expectError(
      send(controller, 's2', { type: 'fillBot', seat: 2, difficulty: 'easy' }),
      'NOT_HOST',
    );
    expectError(
      send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'easy' }),
      'SEAT_TAKEN',
    );
    expectError(
      send(controller, 's1', { type: 'fillBot', seat: 1, difficulty: 'hard' }),
      'SEAT_TAKEN',
    );

    // 转让房主给座位 1 的在线真人；原房主失去权限，新房主获得权限
    expectOk(send(controller, 's1', { type: 'transferHost', seat: 1 }));
    expect(controller.getPublicState()?.hostSeat).toBe(1);
    expectError(send(controller, 's1', { type: 'clearBot', seat: 2 }), 'NOT_HOST');
    expectOk(send(controller, 's2', { type: 'clearBot', seat: 2 }));
    controller.dispose();
  });

  it('请求幂等与畸形/伪造负载；忽略请求体伪造 seat/playerId', () => {
    const { controller } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'easy' }, 'same-id'));
    expectError(
      send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }, 'same-id'),
      'DUPLICATE_REQUEST',
    );
    expect(controller.getPublicState()?.seats[3]).toEqual({ kind: 'empty' });

    // 畸形命令/请求
    expect(controller.handleCommand('s1', null)).toMatchObject({
      ok: false,
      error: { code: 'INVALID_REQUEST' },
    });
    expect(
      controller.handleCommand('s1', { requestId: '', command: { type: 'startGame' } }),
    ).toMatchObject({
      ok: false,
      error: { code: 'INVALID_REQUEST' },
    });
    expect(
      controller.handleCommand('s1', {
        requestId: 'x'.repeat(129),
        command: { type: 'startGame' },
      }),
    ).toMatchObject({ ok: false, error: { code: 'INVALID_REQUEST' } });
    expectError(send(controller, 's1', { type: 'unknownCommand' }), 'INVALID_REQUEST');
    expectError(
      send(controller, 's1', { type: 'submitGameAction', action: { type: 'discard' } }),
      'INVALID_REQUEST',
    );
    expectError(send(controller, 'ghost', { type: 'startGame' }), 'PLAYER_NOT_FOUND');

    // 非房主伪造 fillBot / 额外 seat/playerId 字段不改变身份
    expectError(
      controller.handleCommand('s2', {
        requestId: 'forged-1',
        command: { type: 'fillBot', seat: 3, difficulty: 'easy' },
        playerId: 'player-1',
      }),
      'NOT_HOST',
    );
    expect(controller.getPublicState()?.seats[3]).toEqual({ kind: 'empty' });

    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'startGame' }));
    // s2 在 s1 回合尝试提交动作（伪造 seat 无意义）被拒绝
    const s1View = viewOf(controller, 0);
    const s2View = viewOf(controller, 1);
    expect(s1View).not.toBeNull();
    expect(s2View).not.toBeNull();
    const discardAction = s1View!.legalActions.find((action) => action.type === 'discard');
    expect(discardAction).toBeDefined();
    expectError(
      controller.handleCommand('s2', {
        requestId: 'forged-action',
        command: { type: 'submitGameAction', action: discardAction },
        seat: 0,
      }),
      'NOT_YOUR_TURN',
    );
    controller.dispose();
  });

  it('主动离开/断线：大厅释放座位并转移房主，最后真人离开关闭房间', () => {
    const { controller } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    controller.leave('s1');
    expect(controller.getPublicState()).toMatchObject({ status: 'lobby', hostSeat: 1 });
    expect(controller.getSeatForSession('s1')).toBeNull();
    expect(controller.getPublicState()?.seats[0]).toEqual({ kind: 'empty' });

    controller.leave('s2');
    expect(controller.getPublicState()).toMatchObject({ status: 'closed', hostSeat: -1 });
    expect(controller.getSeatForSession('s2')).toBeNull();
    expect(controller.getSeatCount()).toBe(0);
    controller.dispose();
  });

  it('对局中离开保留座位并标记离线、转移房主；不提供 FR-07 重连', () => {
    const { controller } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    controller.join('s3', '丙');
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'startGame' }));
    controller.leave('s1');
    const publicState = controller.getPublicState();
    expect(publicState?.status).toBe('playing');
    expect(publicState?.hostSeat).toBe(1);
    expect(publicState?.seats[0]).toEqual({ kind: 'human', name: '甲', connected: false });
    expect(controller.getSeatForSession('s1')).toBeNull();
    expectError(
      send(controller, 's1', { type: 'submitGameAction', action: { type: 'discard', tile: 'm1' } }),
      'PLAYER_NOT_FOUND',
    );
    controller.dispose();
  });
});

describe('OnlineRoomController 服务端人机/整局/信息隔离', () => {
  it('2 真人 + 2 简单人机可完成整局到结算，房主回大厅后可开第二局并轮庄', async () => {
    const { controller, scheduler } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'startGame' }));
    const sessions = new Map<SeatIndex, string>([
      [0, 's1'],
      [1, 's2'],
    ]);
    await driveHumans(controller, scheduler, sessions);
    const settled = controller.getPublicState();
    expect(settled?.status).toBe('settled');
    expect(settled?.round).toBe(1);

    const view0 = viewOf(controller, 0);
    const view1 = viewOf(controller, 1);
    expect(view0).not.toBeNull();
    expect(view1).not.toBeNull();
    expect(view0!.settlement).not.toBeNull();
    expect(view1!.settlement).not.toBeNull();
    expect(view0!.settlement).toEqual(view1!.settlement);
    expect(view0!.revealedHands).not.toBeNull();
    expect(view0!.scores.reduce((sum, score) => sum + score, 0)).toBe(0);
    expect(controller.getViewJsonForSeat(2)).toBe('null');

    expectError(send(controller, 's2', { type: 'returnToLobby' }), 'NOT_HOST');
    expectOk(send(controller, 's1', { type: 'returnToLobby' }));
    expect(controller.getPublicState()).toMatchObject({
      status: 'lobby',
      round: 1,
      nextDealerSeat: 1,
    });
    expectOk(send(controller, 's1', { type: 'startGame' }));
    expect(controller.getPublicState()?.round).toBe(2);
    expect(viewOf(controller, 0)?.dealerSeat).toBe(1);
    controller.dispose();
  });

  it('服务端人机异常/非法响应走 fallbackAction 仍能推进合法动作', async () => {
    const scheduler = new FakeScheduler();
    let calls = 0;
    const botRunner: OnlineBotRunner = {
      request() {
        calls += 1;
        if (calls === 1) throw new Error('bot 异常');
        return {
          requestId: 'mismatch',
          action: { type: 'discard', tile: 'm9' },
        } as BotResponse;
      },
    };
    const { controller } = makeController({ scheduler, botRunner });
    controller.join('s1', '甲');
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'normal' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'startGame' }));
    const humanView = viewOf(controller, 0)!;
    const discard = humanView.legalActions.find((action) => action.type === 'discard');
    expect(discard).toBeDefined();
    expectOk(send(controller, 's1', { type: 'submitGameAction', action: discard }));
    const beforeRevision = controller.getPublicState()!.revision;
    await scheduler.advance(0);
    expect(calls).toBeGreaterThan(0);
    expect(controller.getPublicState()!.revision).toBeGreaterThan(beforeRevision);
    // 人机推进后仍处于合法进行中状态或已结算
    expect(['playing', 'settled']).toContain(controller.getPublicState()!.status);
    controller.dispose();
  });

  it('公开状态与 PlayerView 不泄露种子/牌墙/他人手牌/隐藏字段', () => {
    const { controller } = makeController({ seedFactory: () => 987_654_321 });
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'normal' }));
    expectOk(send(controller, 's1', { type: 'startGame' }));

    const publicJson = JSON.stringify(controller.getPublicState());
    const view0Json = controller.getViewJsonForSeat(0);
    const view1Json = controller.getViewJsonForSeat(1);
    for (const json of [publicJson, view0Json, view1Json]) {
      for (const forbidden of [
        '"seed"',
        '"wall"',
        '"rngState"',
        '"pendingClaims"',
        '"hands"',
        '"hand":',
        '"playerId"',
        '"botId"',
        '987654321',
      ]) {
        if (forbidden === '"hand":') continue;
        expect(json).not.toContain(forbidden);
      }
    }
    // 公开状态只含公开座位字段
    const publicSeatKeys = Object.keys(
      (JSON.parse(publicJson) as { seats: Record<string, unknown>[] }).seats[0]!,
    ).sort();
    expect(publicSeatKeys).toEqual(['connected', 'kind', 'name']);

    const view0 = JSON.parse(view0Json) as PlayerView;
    const view1 = JSON.parse(view1Json) as PlayerView;
    expect(view0.seat).toBe(0);
    expect(view1.seat).toBe(1);
    expect(view0.hand.length).toBeGreaterThan(0);
    expect(view1.hand.length).toBeGreaterThan(0);
    expect(view0.hand).not.toEqual(view1.hand);
    // 花牌与合法动作在 PlayerView 中正常出现
    expect(view0.flowers).toHaveLength(4);
    expect(Array.isArray(view0.legalActions)).toBe(true);
    controller.dispose();
  });
});

describe('OnlineRoomController 响应超时', () => {
  it('真人响应窗口超时自动过并广播 claimTimeout，不泄漏隐藏信息', async () => {
    const scenario = await findClaimWindow(1000);
    const { controller, scheduler, events, claimant } = scenario;
    const before = controller.getPublicState()!;
    const claimantView = viewOf(controller, claimant)!;
    expect(claimantView.phase).toBe('claim');
    expect(claimantView.legalActions.some((action) => action.type === 'claim')).toBe(true);

    await scheduler.advance(999);
    expect(events).toEqual([]);
    expect(viewOf(controller, claimant)?.phase).toBe('claim');

    await scheduler.advance(1);
    expect(events).toContainEqual({ type: 'claimTimeout', seat: claimant });
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual(['seat', 'type']);
      expect(event.type).toBe('claimTimeout');
    }
    const after = controller.getPublicState()!;
    expect(after.revision).toBeGreaterThan(before.revision);
    const afterView = viewOf(controller, claimant);
    if (afterView !== null) {
      expect(
        afterView.phase !== 'claim' ||
          !afterView.legalActions.some((action) => action.type === 'claim'),
      ).toBe(true);
    }
    // 超时后若已进入下一真人出牌回合，允许存在新的出牌倒计时；但不应再次触发 claimTimeout。
    expect(events.filter((event) => event.type === 'claimTimeout')).toHaveLength(1);
    await scheduler.advance(1);
    expect(events.filter((event) => event.type === 'claimTimeout')).toHaveLength(1);
    controller.dispose();
  });
});

describe('OnlineRoomController 出牌回合倒计时（FR-15）', () => {
  it('真人出牌 20 秒超时自动打出摸到的牌；离线座位同样超时打出', async () => {
    const scheduler = new FakeScheduler();
    const { controller } = makeController({
      scheduler,
      now: () => scheduler.now,
      seedFactory: () => 42,
      turnTimeoutMs: 20_000,
    });
    controller.join('s0', '甲');
    controller.join('s1', '乙');
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await scheduler.advance(0);
    const viewBefore = viewOf(controller, 0)!;
    expect(viewBefore.phase).toBe('discard');
    const drawn = viewBefore.drawnTile!;
    expect(drawn).not.toBeNull();
    expect(controller.getPublicState()).toMatchObject({
      turnTimeoutMs: 20_000,
      turnDeadlineAt: 20_000,
    });

    const token = controller.getReconnectTokenForSession('s0');
    controller.disconnect('s0');
    await scheduler.advance(19_999);
    expect(viewOf(controller, 0)!.discards).toHaveLength(0);
    await scheduler.advance(1);
    expect(viewOf(controller, 0)!.discards[0]?.tile).toBe(drawn);
    expect(() => controller.previewReconnect(token)).not.toThrow();
    controller.dispose();
  });

  it('重连当前出牌者后重置为完整出牌倒计时', async () => {
    const scheduler = new FakeScheduler();
    const { controller } = makeController({
      scheduler,
      now: () => scheduler.now,
      seedFactory: () => 42,
      turnTimeoutMs: 20_000,
    });
    controller.join('s0', '甲');
    controller.join('s1', '乙');
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await scheduler.advance(0);
    const token = controller.getReconnectTokenForSession('s0');
    const drawn = viewOf(controller, 0)!.drawnTile!;
    controller.disconnect('s0');
    await scheduler.advance(5_000);
    controller.reconnect('s0b', token);
    expect(controller.getPublicState()?.turnDeadlineAt).toBe(25_000);
    await scheduler.advance(19_999);
    expect(viewOf(controller, 0)!.discards).toHaveLength(0);
    await scheduler.advance(1);
    expect(viewOf(controller, 0)!.discards[0]?.tile).toBe(drawn);
    controller.dispose();
  });

  it('turnTimeoutMs 非正整数时拒绝构造', () => {
    expect(() => makeController({ turnTimeoutMs: 0 })).toThrow(RangeError);
    expect(() => makeController({ turnTimeoutMs: 1.5 })).toThrow(RangeError);
  });
});

describe('OnlineRoomController 人机随机延迟（FR-16）', () => {
  it('人机每次行动在 [botDelayMinMs, botDelayMaxMs] 随机延迟后执行，不立即落子', async () => {
    const scheduler = new FakeScheduler();
    const randoms = [0, 0.999999];
    let randomIndex = 0;
    const { controller } = makeController({
      scheduler,
      botDelayMinMs: 1000,
      botDelayMaxMs: 10000,
      botDelayRandom: () => randoms[Math.min(randomIndex++, randoms.length - 1)]!,
    });
    controller.join('h', '甲');
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'startGame' }));
    await scheduler.advance(0);
    const view = viewOf(controller, 0)!;
    const discard = view.legalActions.find((action) => action.type === 'discard');
    expect(discard).toBeDefined();
    const beforeHuman = controller.getPublicState()!.revision;
    expectOk(send(controller, 'h', { type: 'submitGameAction', action: discard }));
    const afterHuman = controller.getPublicState()!.revision;
    expect(afterHuman).toBeGreaterThan(beforeHuman);
    expect(randomIndex).toBe(1);

    // 第一次人机延迟 = 1000 + floor(0 * 9001) = 1000ms
    await scheduler.advance(999);
    expect(controller.getPublicState()!.revision).toBe(afterHuman);
    await scheduler.advance(1);
    const afterFirstBot = controller.getPublicState()!.revision;
    expect(afterFirstBot).toBeGreaterThan(afterHuman);

    // 下一次人机延迟 = 1000 + floor(0.999999 * 9001) = 9999? 计算为 1000+8999=9999? 这里只断言未立即执行且在区间内到时执行。
    await scheduler.advance(999);
    expect(controller.getPublicState()!.revision).toBe(afterFirstBot);
    await scheduler.advance(9001);
    expect(controller.getPublicState()!.revision).toBeGreaterThan(afterFirstBot);
    controller.dispose();
  });

  it('botDelay 配置非法时拒绝构造', () => {
    expect(() => makeController({ botDelayMinMs: -1 })).toThrow(RangeError);
    expect(() => makeController({ botDelayMaxMs: 1.5 })).toThrow(RangeError);
    expect(() => makeController({ botDelayMinMs: 200, botDelayMaxMs: 100 })).toThrow(RangeError);
  });

  it('默认人机延迟区间为 1000–10000ms', async () => {
    const scheduler = new FakeScheduler();
    let playerCounter = 0;
    const controller = new OnlineRoomController({
      code: 'ABC234',
      seedFactory: () => 42,
      playerIdFactory: () => `player-${(playerCounter += 1)}`,
      scheduler,
      botRunner: { request: (request: BotRequest) => handleBotRequest(request) },
    });
    controller.join('h', '甲');
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'startGame' }));
    await scheduler.advance(0);
    const discard = viewOf(controller, 0)!.legalActions.find(
      (action) => action.type === 'discard',
    )!;
    expectOk(send(controller, 'h', { type: 'submitGameAction', action: discard }));
    const revision = controller.getPublicState()!.revision;
    await scheduler.advance(999);
    expect(controller.getPublicState()!.revision).toBe(revision);
    await scheduler.advance(9001);
    expect(controller.getPublicState()!.revision).toBeGreaterThan(revision);
    controller.dispose();
  });
});

describe('OnlineRoomController 规则变体接入（FR-13）', () => {
  it('默认公开标准规则；仅房主在大厅可修改，非法负载与阶段外拒绝', () => {
    const { controller } = makeController({ seedFactory: () => 42 });
    controller.join('s0', '甲');
    controller.join('s1', '乙');
    expect(controller.getPublicState()?.ruleConfig).toEqual({
      minFan: 8,
      allowRobbingKong: true,
    });

    expectError(
      send(controller, 's1', {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 4, allowRobbingKong: true },
      }),
      'NOT_HOST',
    );
    expectError(
      send(controller, 's0', {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 2, allowRobbingKong: true },
      }),
      'INVALID_REQUEST',
    );
    expectError(
      send(controller, 's0', {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 8, allowRobbingKong: true, allowMultipleWinners: false },
      }),
      'INVALID_REQUEST',
    );

    const before = controller.getPublicState()!;
    expectOk(
      send(controller, 's0', {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 0, allowRobbingKong: false },
      }),
    );
    const after = controller.getPublicState()!;
    expect(after.ruleConfig).toEqual({ minFan: 0, allowRobbingKong: false });
    expect(after.revision).toBeGreaterThan(before.revision);

    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'startGame' }));
    expect(controller.getPublicState()?.status).toBe('playing');
    expect(controller.getPublicState()?.ruleConfig).toEqual({
      minFan: 0,
      allowRobbingKong: false,
    });
    expectError(
      send(controller, 's0', {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 8, allowRobbingKong: true },
      }),
      'INVALID_STATE',
    );
    controller.dispose();
  });

  it('服务端人机请求携带当前房间 minFan', async () => {
    const requests: BotRequest[] = [];
    const { controller, scheduler } = makeController({
      seedFactory: () => 42,
      botRunner: {
        request: (request) => {
          requests.push(request);
          return handleBotRequest(request);
        },
      },
    });
    controller.join('s0', '甲');
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 1, difficulty: 'hard' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'hard' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'hard' }));
    expectOk(
      send(controller, 's0', {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 4, allowRobbingKong: true },
      }),
    );
    expectOk(send(controller, 's0', { type: 'startGame' }));

    // 座位 0 为真人庄家：先打一张牌，随后人机开始行动
    await scheduler.advance(0);
    const hostView = viewOf(controller, 0);
    expect(hostView).not.toBeNull();
    const discard = hostView!.legalActions.find((action) => action.type === 'discard');
    expect(discard).toBeDefined();
    expectOk(send(controller, 's0', { type: 'submitGameAction', action: discard }));
    for (let step = 0; step < 100 && requests.length === 0; step += 1) {
      await scheduler.advance(50);
    }
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.minFan).toBe(4);
    }
    controller.dispose();
  });
});

describe('OnlineRoomController 困难难度接入（FR-10）', () => {
  it('hard 人机可补入/切换并正常参与整局到结算', async () => {
    const { controller, scheduler } = makeController({ seedFactory: () => 42 });
    controller.join('s0', '甲');
    controller.join('s1', '乙');
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'hard' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'hard' }));
    expect(controller.getPublicState()?.seats[2]).toMatchObject({
      kind: 'bot',
      difficulty: 'hard',
    });
    expectOk(send(controller, 's0', { type: 'setBotDifficulty', seat: 3, difficulty: 'normal' }));
    expect(controller.getPublicState()?.seats[3]).toMatchObject({ difficulty: 'normal' });
    expectOk(send(controller, 's0', { type: 'setBotDifficulty', seat: 3, difficulty: 'hard' }));
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await driveHumans(
      controller,
      scheduler,
      new Map<SeatIndex, string>([
        [0, 's0'],
        [1, 's1'],
      ]),
    );
    expect(controller.getPublicState()?.status).toBe('settled');
    controller.dispose();
  });
});

function createCloudStoreFake(appended: CloudHandInput[]): CloudRecordStore {
  return {
    appendHandRecords(records) {
      appended.push(...records);
      return records.length;
    },
    listByAccount() {
      return {
        records: [],
        nextCursor: null,
        summary: { totalHands: 0, wins: 0, highestFan: 0, netScore: 0 },
      };
    },
    getByIdForAccount() {
      return null;
    },
    getSummary() {
      return { totalHands: 0, wins: 0, highestFan: 0, netScore: 0 };
    },
    clearForAccount() {},
  };
}

describe('OnlineRoomController 对局历史/云端战绩与账号绑定（FR-14）', () => {
  it('每局结算追加公开历史并为绑定账号写入云端战绩；访客不写、防重且返回大厅保留', async () => {
    const appended: CloudHandInput[] = [];
    const { controller, scheduler } = makeController({
      seedFactory: () => 42,
      now: () => Date.UTC(2026, 11, 18, 12, 0, 0),
      roomInstanceId: 'room-instance-fixed',
      cloudRecordStore: createCloudStoreFake(appended),
    });
    controller.join('s0', '甲', 101);
    controller.join('s1', '乙', null);
    controller.join('s2', '丙', 202);
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await driveHumans(
      controller,
      scheduler,
      new Map<SeatIndex, string>([
        [0, 's0'],
        [1, 's1'],
        [2, 's2'],
      ]),
    );
    expect(controller.getPublicState()?.status).toBe('settled');
    const history = controller.getHandHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      round: 1,
      playedAt: '2026-12-18T12:00:00.000Z',
      dealerSeat: 0,
      ruleConfig: { minFan: 8, allowMultipleWinners: false, allowRobbingKong: true },
    });
    expect(history[0]!.seats.map((seat) => seat.kind)).toEqual(['human', 'human', 'human', 'bot']);
    const serializedHistory = JSON.stringify(history);
    expect(serializedHistory).not.toContain('account');
    expect(serializedHistory).not.toContain('username');
    expect(serializedHistory).not.toContain('player-');

    expect(appended).toHaveLength(2);
    expect(appended.map((entry) => entry.accountId).sort()).toEqual([101, 202]);
    expect(appended.map((entry) => entry.seat).sort()).toEqual([0, 2]);
    for (const entry of appended) {
      expect(entry.roomInstanceId).toBe('room-instance-fixed');
      expect(entry.roomCode).toBe('ABC234');
      expect(entry.round).toBe(1);
      expect(entry.hand.seats[1]).toEqual({ kind: 'human', name: '乙' });
    }

    expectOk(send(controller, 's0', { type: 'returnToLobby' }));
    expect(controller.getHandHistory()).toHaveLength(1);
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await driveHumans(
      controller,
      scheduler,
      new Map<SeatIndex, string>([
        [0, 's0'],
        [1, 's1'],
        [2, 's2'],
      ]),
    );
    expect(controller.getHandHistory()).toHaveLength(2);
    expect(controller.getHandHistory().map((record) => record.round)).toEqual([1, 2]);
    expect(appended).toHaveLength(4);
    controller.dispose();
  });

  it('断线重连保留原座位账号绑定，云端写入失败不阻塞结算', async () => {
    const appended: CloudHandInput[] = [];
    const failingStore: CloudRecordStore = {
      ...createCloudStoreFake(appended),
      appendHandRecords() {
        throw new Error('sqlite unavailable');
      },
    };
    const { controller, scheduler } = makeController({
      seedFactory: () => 42,
      cloudRecordStore: failingStore,
    });
    controller.join('s0', '甲', 303);
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    const token = controller.getReconnectTokenForSession('s0');
    expect(token.length).toBeGreaterThan(0);
    controller.disconnect('s0');
    controller.reconnect('s0-new', token);
    expectOk(send(controller, 's0-new', { type: 'startGame' }));
    await driveHumans(controller, scheduler, new Map<SeatIndex, string>([[0, 's0-new']]));
    expect(controller.getPublicState()?.status).toBe('settled');
    expect(controller.getHandHistory()).toHaveLength(1);
    controller.dispose();
  });
});

describe('OnlineRoomController 大厅 10 分钟未开始自动解散（FR-14）', () => {
  it('大厅计时到期广播 lobby_timeout、关闭房间并请求销毁；大厅操作不重置', async () => {
    const disposals: string[] = [];
    const { controller, scheduler, events } = makeController({
      lobbyAutoDissolveMs: 600_000,
      onDisposeRequested: (reason) => disposals.push(reason),
    });
    controller.join('s0', '甲');
    controller.join('s1', '乙');
    await scheduler.advance(300_000);
    expectOk(send(controller, 's0', { type: 'renameHuman', name: '甲改' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    await scheduler.advance(299_999);
    expect(events.some((event) => event.type === 'roomClosed')).toBe(false);
    await scheduler.advance(1);
    expect(events).toContainEqual({ type: 'roomClosed', reason: 'lobby_timeout' });
    expect(controller.getPublicState()?.status).toBe('closed');
    expect(disposals).toEqual(['lobby_timeout']);
    expect(controller.getHandHistory()).toEqual([]);
    controller.dispose();
  });

  it('startGame 取消大厅计时；playing 期间不触发大厅超时', async () => {
    const { controller, scheduler, events } = makeController({
      lobbyAutoDissolveMs: 600_000,
    });
    controller.join('s0', '甲');
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    await scheduler.advance(1000);
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await scheduler.advance(900_000);
    expect(controller.getPublicState()?.status).toBe('playing');
    expect(events.some((event) => event.type === 'roomClosed')).toBe(false);
    controller.dispose();
  });

  it('returnToLobby 后重新开始 10 分钟计时', async () => {
    const { controller, scheduler, events } = makeController({
      lobbyAutoDissolveMs: 600_000,
      seedFactory: () => 42,
    });
    controller.join('s0', '甲');
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 1, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's0', { type: 'startGame' }));
    await driveHumans(controller, scheduler, new Map<SeatIndex, string>([[0, 's0']]));
    expect(controller.getPublicState()?.status).toBe('settled');
    expectOk(send(controller, 's0', { type: 'returnToLobby' }));
    expect(controller.getPublicState()?.status).toBe('lobby');
    await scheduler.advance(599_999);
    expect(events.some((event) => event.type === 'roomClosed')).toBe(false);
    await scheduler.advance(1);
    expect(events).toContainEqual({ type: 'roomClosed', reason: 'lobby_timeout' });
    expect(controller.getPublicState()?.status).toBe('closed');
    controller.dispose();
  });
});
