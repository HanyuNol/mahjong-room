import { describe, expect, it } from 'vitest';
import { handleBotRequest, type BotRequest } from '@mahjong/ai';
import type { Action, PlayerView, SeatIndex } from '@mahjong/core';
import type {
  ProtocolErrorCode,
  RoomCommand,
  RoomCommandAck,
  ServerEvent,
} from '@mahjong/protocol';
import {
  OnlineRoomController,
  type OnlineScheduler,
  type OnlineRoomControllerOptions,
} from '../src/online/OnlineRoomController';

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
    if (typeof handle === 'number') this.tasks.delete(handle);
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
  let playerCounter = 0;
  const controller = new OnlineRoomController({
    code: 'ABC234',
    seedFactory: () => 42,
    playerIdFactory: () => `player-${(playerCounter += 1)}`,
    scheduler,
    botRunner: { request: (request: BotRequest) => handleBotRequest(request) },
    botDelayMinMs: 0,
    botDelayMaxMs: 0,
    onEvent: (event) => events.push(event),
    ...overrides,
  });
  return { controller, scheduler, events };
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
  if (!ack.ok) expect(ack.error.code).toBe(code);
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
    if (publicState.status !== 'playing') throw new Error(`意外状态：${publicState.status}`);
    let acted = false;
    for (const seat of [0, 1, 2, 3] as const) {
      const session = sessions.get(seat);
      if (session === undefined) continue;
      const view = viewOf(controller, seat);
      if (view === null || view.legalActions.length === 0) continue;
      expectOk(
        send(controller, session, {
          type: 'submitGameAction',
          action: chooseSimple(view.legalActions),
        }),
      );
      acted = true;
      break;
    }
    if (!acted) await scheduler.advance(0);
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
        return { controller, scheduler, events, sessions, claimant };
      }
      let acted = false;
      for (const seat of [0, 1, 2, 3] as const) {
        const view = viewOf(controller, seat);
        if (view === null || view.phase !== 'discard' || view.legalActions.length === 0) {
          continue;
        }
        expectOk(
          send(controller, sessions.get(seat)!, {
            type: 'submitGameAction',
            action: chooseSimple(view.legalActions),
          }),
        );
        acted = true;
        break;
      }
      if (!acted) break;
    }
    controller.dispose();
  }
  throw new Error('未找到可用的响应窗口种子');
}

describe('OnlineRoomController 断线重连与清理（FR-08）', () => {
  it('令牌不进入公开状态；重连轮换令牌并恢复同一座位/手牌/视图', async () => {
    const tokens: string[] = [];
    let tokenSeq = 0;
    const { controller, scheduler } = makeController({
      seedFactory: () => 42,
      tokenFactory: () => {
        tokenSeq += 1;
        const token = `tok-${tokenSeq}-${'x'.repeat(32)}`;
        tokens.push(token);
        return token;
      },
    });
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    const token1 = controller.getReconnectTokenForSession('s1');
    const token2 = controller.getReconnectTokenForSession('s2');
    expect(token1).toBe(tokens[0]);
    expect(token2).toBe(tokens[1]);
    expect(token1.length).toBeGreaterThanOrEqual(32);

    const publicJson = JSON.stringify(controller.getPublicState());
    expect(publicJson).not.toContain(token1);
    expect(publicJson).not.toContain(token2);

    expectOk(send(controller, 's1', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 's1', { type: 'startGame' }));
    const beforeView = controller.getViewJsonForSeat(1);
    expect(controller.getPublicState()?.seats[1]).toMatchObject({
      kind: 'human',
      name: '乙',
      connected: true,
    });

    controller.disconnect('s2');
    const offline = controller.getPublicState();
    expect(offline?.seats[1]).toMatchObject({ kind: 'human', name: '乙', connected: false });
    expect(controller.getSeatForSession('s2')).toBeNull();
    expect(controller.getViewJsonForSeat(1)).toBe(beforeView);
    expect(JSON.stringify(offline)).not.toContain(token2);

    expect(controller.previewReconnect(token2)).toEqual({ name: '乙', seat: 1 });
    const result = controller.reconnect('s2-new', token2);
    expect(result.seat).toBe(1);
    expect(result.token).not.toBe(token2);
    expect(controller.getReconnectTokenForSession('s2-new')).toBe(result.token);
    expect(controller.getViewJsonForSeat(1)).toBe(beforeView);
    expect(controller.getPublicState()?.seats[1]).toMatchObject({ connected: true });
    expect(() => controller.previewReconnect(token2)).toThrowError(/重连已过期/);
    expect(() => controller.reconnect('other', token2)).toThrowError(/重连已过期/);
    await scheduler.advance(0);
    controller.dispose();
  });

  it('默认令牌长度与字符集安全；断线房主重连不自动拿回房主', () => {
    const { controller } = makeController();
    controller.join('s1', '甲');
    controller.join('s2', '乙');
    const token1 = controller.getReconnectTokenForSession('s1');
    const token2 = controller.getReconnectTokenForSession('s2');
    expect(token1.length).toBeGreaterThanOrEqual(32);
    expect(token1).not.toBe(token2);
    expect(/^[A-Za-z0-9_-]+$/.test(token1)).toBe(true);

    controller.disconnect('s1');
    expect(controller.getPublicState()?.hostSeat).toBe(1);
    expect(controller.getPublicState()?.seats[0]).toMatchObject({ connected: false });
    controller.reconnect('s1-new', token1);
    expect(controller.getPublicState()?.hostSeat).toBe(1);
    expect(controller.getPublicState()?.seats[0]).toMatchObject({
      name: '甲',
      connected: true,
    });
    controller.dispose();
  });

  it('大厅断线保留座位，窗口过期后释放并拒绝旧令牌', async () => {
    const { controller, scheduler } = makeController({
      reconnectWindowMs: 1000,
      emptyRoomCleanupMs: 2000,
    });
    controller.join('h', '甲');
    controller.join('g', '乙');
    const guestToken = controller.getReconnectTokenForSession('g');
    controller.disconnect('g');
    expect(controller.getPublicState()?.seats[1]).toMatchObject({
      kind: 'human',
      connected: false,
    });
    await scheduler.advance(999);
    expect(controller.getPublicState()?.seats[1]).toMatchObject({ kind: 'human' });
    await scheduler.advance(1);
    expect(controller.getPublicState()?.seats[1]).toEqual({ kind: 'empty' });
    expect(() => controller.previewReconnect(guestToken)).toThrowError(/重连已过期/);
    expect(controller.getPublicState()?.status).toBe('lobby');
    expect(controller.join('g2', '丙')).toEqual({ seat: 1 });
    controller.dispose();
  });

  it('对局中超过重连窗口仍保留离线座位与令牌；无真人清理超时销毁房间', async () => {
    const disposals: string[] = [];
    const events: ServerEvent[] = [];
    const { controller, scheduler } = makeController({
      seedFactory: () => 4,
      reconnectWindowMs: 1000,
      emptyRoomCleanupMs: 1500,
      onDisposeRequested: (reason) => disposals.push(reason),
      onEvent: (event) => events.push(event),
    });
    controller.join('h', '甲');
    controller.join('g', '乙');
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'startGame' }));
    await scheduler.advance(0);
    const hostToken = controller.getReconnectTokenForSession('h');
    const guestToken = controller.getReconnectTokenForSession('g');
    controller.disconnect('h');
    controller.disconnect('g');
    const afterDrop = controller.getPublicState();
    expect(afterDrop?.status).toBe('playing');
    expect(afterDrop?.seats[0]).toMatchObject({ kind: 'human', connected: false });
    expect(afterDrop?.seats[1]).toMatchObject({ kind: 'human', connected: false });
    const revision = afterDrop!.revision;
    await scheduler.advance(0);
    expect(controller.getPublicState()?.revision).toBe(revision);
    expect(controller.getPublicState()?.status).toBe('playing');

    await scheduler.advance(1000);
    expect(controller.getPublicState()?.status).toBe('playing');
    expect(controller.getPublicState()?.seats[0]).toMatchObject({
      kind: 'human',
      connected: false,
    });
    expect(controller.getPublicState()?.seats[1]).toMatchObject({
      kind: 'human',
      connected: false,
    });
    // FR-15：playing 阶段超过重连窗口仍允许凭原令牌回到原座位，不自动代打。
    expect(() => controller.previewReconnect(hostToken)).not.toThrow();
    expect(() => controller.previewReconnect(guestToken)).not.toThrow();
    expect(disposals).toEqual([]);

    await scheduler.advance(500);
    expect(disposals).toEqual(['abandoned']);
    expect(events).toContainEqual({ type: 'roomClosed', reason: 'abandoned' });
    expect(() => controller.previewReconnect(hostToken)).toThrowError(/重连已过期/);
    controller.dispose();
  });

  it('全部离线后窗口内有人重连会取消清理计时', async () => {
    const disposals: string[] = [];
    const { controller, scheduler } = makeController({
      seedFactory: () => 42,
      reconnectWindowMs: 1000,
      emptyRoomCleanupMs: 1500,
      onDisposeRequested: (reason) => disposals.push(reason),
    });
    controller.join('h', '甲');
    controller.join('g', '乙');
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'startGame' }));
    const hostToken = controller.getReconnectTokenForSession('h');
    controller.disconnect('h');
    await scheduler.advance(500);
    expect(controller.reconnect('h2', hostToken).seat).toBe(0);
    await scheduler.advance(5000);
    expect(disposals).toEqual([]);
    expect(controller.getPublicState()?.seats[0]).toMatchObject({ connected: true });
    expect(controller.getPublicState()?.seats[1]).toMatchObject({ connected: true });
    controller.dispose();
  });

  it('离线真人在响应窗口仍被超时自动过；重连后不再被当作超时对象', async () => {
    const scenario = await findClaimWindow(1000);
    const { controller, scheduler, events, sessions, claimant } = scenario;
    const sessionId = sessions.get(claimant)!;
    const token = controller.getReconnectTokenForSession(sessionId);
    controller.disconnect(sessionId);
    expect(controller.getPublicState()?.seats[claimant]).toMatchObject({ connected: false });
    await scheduler.advance(999);
    expect(events).toEqual([]);
    controller.reconnect(`${sessionId}-new`, token);
    expect(controller.getPublicState()?.seats[claimant]).toMatchObject({ connected: true });
    await scheduler.advance(10);
    expect(events.some((event) => event.type === 'claimTimeout' && event.seat === claimant)).toBe(
      false,
    );
    controller.dispose();

    const second = await findClaimWindow(1000);
    const secondSession = second.sessions.get(second.claimant)!;
    second.controller.disconnect(secondSession);
    await second.scheduler.advance(1000);
    expect(second.events).toContainEqual({ type: 'claimTimeout', seat: second.claimant });
    const view = viewOf(second.controller, second.claimant);
    if (view !== null) {
      expect(
        view.phase !== 'claim' || !view.legalActions.some((action) => action.type === 'claim'),
      ).toBe(true);
    }
    second.controller.dispose();
  });

  it('主动离开清除令牌不可重连；窗口内未响应过期正常清理', async () => {
    const clean = makeController();
    clean.controller.join('a', '甲');
    clean.controller.join('b', '乙');
    const guestToken = clean.controller.getReconnectTokenForSession('b');
    clean.controller.leave('b');
    expect(clean.controller.getPublicState()?.seats[1]).toEqual({ kind: 'empty' });
    expect(() => clean.controller.previewReconnect(guestToken)).toThrowError(/重连已过期/);
    clean.controller.dispose();
  });

  it('dissolveRoom 仅房主可用：关闭状态、广播 roomClosed、请求销毁；后续命令被拒', () => {
    const disposals: string[] = [];
    const { controller, events } = makeController({
      onDisposeRequested: (reason) => disposals.push(reason),
    });
    controller.join('h', '甲');
    controller.join('g', '乙');
    expectError(send(controller, 'g', { type: 'dissolveRoom' }), 'NOT_HOST');
    expectOk(send(controller, 'h', { type: 'dissolveRoom' }));
    expect(controller.getPublicState()).toMatchObject({ status: 'closed', hostSeat: -1 });
    expect(controller.getPublicState()?.seats).toEqual([
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
    ]);
    expect(events).toContainEqual({ type: 'roomClosed', reason: 'host_dissolved' });
    expect(disposals).toEqual(['host_dissolved']);
    expectError(send(controller, 'h', { type: 'startGame' }), 'ROOM_CLOSED');
    expect(() => controller.previewReconnect('whatever')).toThrowError(/重连已过期/);
    controller.dispose();
  });

  it('结算阶段断线过期释放座位；房主可在结算解散', async () => {
    const { controller, scheduler } = makeController({
      seedFactory: () => 42,
      reconnectWindowMs: 500,
    });
    controller.join('h', '甲');
    controller.join('g', '乙');
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'startGame' }));
    await driveHumans(
      controller,
      scheduler,
      new Map<SeatIndex, string>([
        [0, 'h'],
        [1, 'g'],
      ]),
    );
    expect(controller.getPublicState()?.status).toBe('settled');
    controller.disconnect('g');
    expect(controller.getPublicState()?.seats[1]).toMatchObject({ connected: false });
    await scheduler.advance(500);
    expect(controller.getPublicState()?.seats[1]).toEqual({ kind: 'empty' });
    expect(controller.getPublicState()?.status).toBe('settled');
    expectOk(send(controller, 'h', { type: 'dissolveRoom' }));
    expect(controller.getPublicState()?.status).toBe('closed');
    controller.dispose();
  });

  it('对局结束进入 settled 时给已超时离线玩家重新一个完整重连窗口，窗口后释放座位', async () => {
    const { controller, scheduler } = makeController({
      seedFactory: () => 4,
      reconnectWindowMs: 1000,
      turnTimeoutMs: 100,
      responseTimeoutMs: 100,
    });
    controller.join('h', '甲');
    controller.join('g', '乙');
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(send(controller, 'h', { type: 'startGame' }));
    await scheduler.advance(0);
    const guestToken = controller.getReconnectTokenForSession('g');
    controller.disconnect('g');
    await scheduler.advance(1000);
    expect(controller.getPublicState()?.status).toBe('playing');
    expect(() => controller.previewReconnect(guestToken)).not.toThrow();

    // 离线玩家与未操作的真人由出牌倒计时/响应超时自动推进至结算。
    let settled = false;
    for (let step = 0; step < 5000; step += 1) {
      await scheduler.advance(100);
      if (controller.getPublicState()?.status === 'settled') {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    // 进入 settled 时重新获得完整重连窗口。
    await scheduler.advance(500);
    expect(() => controller.previewReconnect(guestToken)).not.toThrow();
    await scheduler.advance(500);
    expect(controller.getPublicState()?.seats[1]).toEqual({ kind: 'empty' });
    expect(() => controller.previewReconnect(guestToken)).toThrowError(/重连已过期/);
    controller.dispose();
  });
});

describe('旧会话在线接管（FR-08）', () => {
  it('有效令牌可接管尚未被标记断线的旧会话并轮换令牌，旧会话命令被拒', async () => {
    const { controller } = makeController();
    controller.join('old', '甲');
    controller.join('other', '乙');
    const token = controller.getReconnectTokenForSession('old');
    const result = controller.reconnect('new', token);
    expect(result.seat).toBe(0);
    expect(result.token).not.toBe(token);
    expect(controller.getPublicState()?.seats[0]).toMatchObject({
      kind: 'human',
      name: '甲',
      connected: true,
    });
    expect(controller.getSeatForSession('old')).toBeNull();
    expect(controller.getSeatForSession('new')).toBe(0);
    expect(controller.getReconnectTokenForSession('old')).toBe('');
    expect(controller.getReconnectTokenForSession('new')).toBe(result.token);
    expectError(
      send(controller, 'old', { type: 'renameHuman', name: '旧会话' }),
      'PLAYER_NOT_FOUND',
    );
    expect(() => controller.previewReconnect(token)).toThrowError(/重连已过期/);
    await Promise.resolve();
    controller.dispose();
  });
});
