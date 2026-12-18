import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import type { PlayerView } from '@mahjong/core';
import {
  PROTOCOL_VERSION,
  ROOM_PROTOCOL_MESSAGES,
  type PublicRoomView,
  type RoomCommand,
  type RoomCommandAck,
  type ServerEvent,
} from '@mahjong/protocol';
import { createMahjongServer } from '../src/server';
import { MAHJONG_ROOM_NAME } from '../src/rooms/MahjongRoom';

let testServer: ColyseusTestServer;
let requestSeq = 0;

interface RawSeat {
  kind: string;
  name: string;
  connected: boolean;
  difficulty: string;
}

interface RawPrivateView {
  seat?: number;
  json?: string;
  reconnectToken?: string;
}

interface RawRoomState {
  code: string;
  status: string;
  hostSeat: number;
  seats: RawSeat[];
  round: number;
  nextDealerSeat: number;
  ruleMinFan: number;
  ruleAllowRobbingKong: boolean;
  turnDeadlineAt: number;
  turnTimeoutMs: number;
  handHistoryJson: string;
  revision: number;
  privateViews: RawPrivateView[];
}

interface TestRoom {
  roomId: string;
  sessionId: string;
  state: RawRoomState;
  request(type: string, payload: unknown): Promise<unknown>;
  onMessage(type: string, callback: (payload: unknown) => void): () => void;
  waitForInitialState(): Promise<void>;
  waitForNextPatch(): Promise<void>;
  leave(consented?: boolean): Promise<number>;
}

function asRoom(room: unknown): TestRoom {
  return room as TestRoom;
}

async function createRoom(name: string): Promise<TestRoom> {
  const room = asRoom(
    await testServer.sdk.create(MAHJONG_ROOM_NAME, {
      name,
      protocolVersion: PROTOCOL_VERSION,
    }),
  );
  await room.waitForInitialState();
  return room;
}

async function joinRoom(code: string, name: string): Promise<TestRoom> {
  const room = asRoom(
    await testServer.sdk.joinById(code, {
      name,
      protocolVersion: PROTOCOL_VERSION,
    }),
  );
  await room.waitForInitialState();
  return room;
}

async function reconnectRoom(code: string, token: string): Promise<TestRoom> {
  const room = asRoom(
    await testServer.sdk.joinById(code, {
      reconnectToken: token,
      protocolVersion: PROTOCOL_VERSION,
    }),
  );
  await room.waitForInitialState();
  return room;
}

async function send(
  room: TestRoom,
  command: RoomCommand | unknown,
  requestId = `net-${(requestSeq += 1)}`,
): Promise<RoomCommandAck> {
  return (await room.request(ROOM_PROTOCOL_MESSAGES.command, {
    requestId,
    command,
  })) as RoomCommandAck;
}

function expectOk(ack: RoomCommandAck): asserts ack is Extract<RoomCommandAck, { ok: true }> {
  expect(ack.ok, JSON.stringify(ack)).toBe(true);
}

function expectError(ack: RoomCommandAck, code: string): void {
  expect(ack.ok).toBe(false);
  if (!ack.ok) {
    expect(ack.error.code).toBe(code);
    expect(ack.error.message.length).toBeGreaterThan(0);
  }
}

function publicState(room: TestRoom): PublicRoomView {
  const state = room.state;
  return {
    code: state.code,
    status: state.status as PublicRoomView['status'],
    hostSeat: state.hostSeat,
    seats: state.seats.map((seat) => {
      if (seat.kind === 'human') {
        return { kind: 'human', name: seat.name, connected: seat.connected };
      }
      if (seat.kind === 'bot') {
        return {
          kind: 'bot',
          name: seat.name,
          difficulty:
            seat.difficulty === 'hard' ? 'hard' : seat.difficulty === 'normal' ? 'normal' : 'easy',
        };
      }
      return { kind: 'empty' };
    }) as PublicRoomView['seats'],
    round: state.round,
    nextDealerSeat: state.nextDealerSeat as PublicRoomView['nextDealerSeat'],
    ruleConfig: {
      minFan: state.ruleMinFan as PublicRoomView['ruleConfig']['minFan'],
      allowRobbingKong: state.ruleAllowRobbingKong,
    },
    turnDeadlineAt: state.turnDeadlineAt,
    turnTimeoutMs: state.turnTimeoutMs,
    revision: state.revision,
  };
}

function ownPrivateView(room: TestRoom): { seat: number; view: PlayerView | null } {
  const entries = room.state.privateViews
    .map((entry, slot) => ({ entry, slot }))
    .filter(({ entry }) => typeof entry.seat === 'number' && typeof entry.json === 'string');
  expect(entries).toHaveLength(1);
  const own = entries[0]!;
  return {
    seat: own.entry.seat!,
    view: JSON.parse(own.entry.json!) as PlayerView | null,
  };
}

function ownReconnectToken(room: TestRoom): string {
  const entries = room.state.privateViews
    .map((entry) => entry)
    .filter((entry) => typeof entry.seat === 'number' && typeof entry.json === 'string');
  expect(entries).toHaveLength(1);
  return entries[0]?.reconnectToken ?? '';
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 5000,
  message = '等待条件超时',
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(message);
    await new Promise<void>((resolve) => setTimeout(resolve, 15));
  }
}

beforeAll(async () => {
  testServer = await boot(
    createMahjongServer({
      webDistPath: null,
      responseTimeoutMs: 500,
      seedFactory: () => 4,
      reconnectWindowMs: 300,
      emptyRoomCleanupMs: 450,
    }),
  );
});

afterEach(async () => {
  await testServer.cleanup();
});

afterAll(async () => {
  await testServer.shutdown();
});

describe('在线房间网络与状态隔离', () => {
  it('创建/加入：自定义房间码、私有大厅状态、命令回执与按座位私有视图', async () => {
    const host = await createRoom('甲');
    expect(host.roomId).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    expect(host.state.code).toBe(host.roomId);
    expect(publicState(host)).toMatchObject({
      code: host.roomId,
      status: 'lobby',
      hostSeat: 0,
      round: 0,
      nextDealerSeat: 0,
      turnDeadlineAt: 0,
      turnTimeoutMs: 20_000,
    });
    expect(host.state.privateViews.filter((entry) => entry.json !== undefined)).toHaveLength(1);
    expect(host.state.handHistoryJson).toBe('[]');
    expect(ownPrivateView(host)).toEqual({ seat: 0, view: null });

    const guest = await joinRoom(host.roomId, '乙');
    await waitFor(() => host.state.seats.filter((seat) => seat.kind === 'human').length === 2);
    expect(publicState(guest).seats.slice(0, 2)).toEqual([
      { kind: 'human', name: '甲', connected: true },
      { kind: 'human', name: '乙', connected: true },
    ]);
    expect(ownPrivateView(guest)).toEqual({ seat: 1, view: null });
    expect(guest.state.privateViews.filter((entry) => entry.json !== undefined)).toHaveLength(1);
    expect(guest.state.privateViews[0]?.json).toBeUndefined();
    expect(host.state.privateViews[1]?.json).toBeUndefined();

    // 非房主与重复请求
    expectError(await send(guest, { type: 'fillBot', seat: 2, difficulty: 'easy' }), 'NOT_HOST');
    const first = await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }, 'dup-net');
    expectOk(first);
    expectError(
      await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }, 'dup-net'),
      'DUPLICATE_REQUEST',
    );
    expect(host.state.seats[3]).toMatchObject({ kind: 'empty' });
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'normal' }));
    await waitFor(
      () => guest.state.seats[2]?.kind === 'bot' && guest.state.seats[3]?.kind === 'bot',
    );
    expect(guest.state.seats[2]).toMatchObject({ difficulty: 'easy' });
    expect(guest.state.seats[3]).toMatchObject({ difficulty: 'normal' });

    // 开局后双方各自拿到自己的 PlayerView，其他座位视图不泄露
    expectOk(await send(host, { type: 'startGame' }));
    await waitFor(() => host.state.status === 'playing' && guest.state.status === 'playing');
    const hostPrivate = ownPrivateView(host);
    const guestPrivate = ownPrivateView(guest);
    expect(hostPrivate.seat).toBe(0);
    expect(guestPrivate.seat).toBe(1);
    expect(hostPrivate.view?.seat).toBe(0);
    expect(guestPrivate.view?.seat).toBe(1);
    expect(hostPrivate.view?.hand.length).toBeGreaterThan(0);
    expect(guestPrivate.view?.hand.length).toBeGreaterThan(0);
    expect(hostPrivate.view?.hand).not.toEqual(guestPrivate.view?.hand);
    expect(host.state.privateViews[1]?.json).toBeUndefined();
    expect(guest.state.privateViews[0]?.json).toBeUndefined();

    for (const room of [host, guest]) {
      const raw = JSON.stringify(room.state);
      for (const forbidden of ['"seed"', '"wall"', '"rngState"', '"pendingClaims"', '"hands"']) {
        expect(raw).not.toContain(forbidden);
      }
      expect(publicState(room).seats.every((seat) => !('playerId' in seat))).toBe(true);
    }

    await host.leave();
    await guest.leave();
  });

  it('加入失败返回中文错误：非法昵称/协议版本/同名/进行中/不存在房间', async () => {
    const host = await createRoom('甲');
    await expect(
      testServer.sdk.create(MAHJONG_ROOM_NAME, {
        name: '',
        protocolVersion: PROTOCOL_VERSION,
      }),
    ).rejects.toThrow(/昵称/);
    await expect(joinRoom(host.roomId, '甲')).rejects.toThrow(/同名/);
    await expect(
      testServer.sdk.joinById(host.roomId, {
        name: '乙',
        protocolVersion: PROTOCOL_VERSION + 1,
      }),
    ).rejects.toThrow(/协议版本/);
    await expect(joinRoom('ZZZZZZ', '乙')).rejects.toThrow();

    const guest = await joinRoom(host.roomId, '乙');
    expectOk(await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'startGame' }));
    await waitFor(() => host.state.status === 'playing');
    await expect(joinRoom(host.roomId, '丙')).rejects.toThrow(/无法加入|已开始|已结算/);

    await host.leave();
    await guest.leave();
  });

  it('3 真人 + 1 人机与 4 真人 + 0 人机可在线开局', async () => {
    const host = await createRoom('甲');
    await joinRoom(host.roomId, '乙');
    await joinRoom(host.roomId, '丙');
    await waitFor(() => host.state.seats.filter((seat) => seat.kind === 'human').length === 3);
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'hard' }));
    await waitFor(() => host.state.seats[3]?.kind === 'bot');
    expect(publicState(host).seats[3]).toMatchObject({
      kind: 'bot',
      difficulty: 'hard',
    });
    expectOk(await send(host, { type: 'startGame' }));
    await waitFor(() => host.state.status === 'playing');
    const room1 = host;

    // 清理第一个房间再建 4 真人房间
    await testServer.cleanup();
    const host4 = await createRoom('甲');
    await joinRoom(host4.roomId, '乙');
    await joinRoom(host4.roomId, '丙');
    await joinRoom(host4.roomId, '丁');
    await waitFor(() => host4.state.seats.filter((seat) => seat.kind === 'human').length === 4);
    expectOk(await send(host4, { type: 'startGame' }));
    await waitFor(() => host4.state.status === 'playing');
    void room1;
  });

  it('响应窗口超时自动过并广播公开 claimTimeout 事件', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    expectOk(await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'startGame' }));

    const events: ServerEvent[] = [];
    host.onMessage(ROOM_PROTOCOL_MESSAGES.event, (payload) => {
      events.push(payload as ServerEvent);
    });
    guest.onMessage(ROOM_PROTOCOL_MESSAGES.event, (payload) => {
      events.push(payload as ServerEvent);
    });

    await waitFor(() => {
      const hostView = ownPrivateView(host).view;
      return hostView?.phase === 'discard' && hostView.legalActions.length > 0;
    });
    const hostView = ownPrivateView(host).view!;
    const discard = hostView.legalActions.find((action) => action.type === 'discard');
    expect(discard).toBeDefined();
    expectOk(await send(host, { type: 'submitGameAction', action: discard }));

    await waitFor(() => {
      const guestView = ownPrivateView(guest).view;
      return (
        guestView?.phase === 'claim' &&
        guestView.legalActions.some((action) => action.type === 'claim')
      );
    });
    const guestView = ownPrivateView(guest).view!;
    expect(
      guestView.legalActions.some(
        (action) => action.type === 'claim' && action.claim.kind === 'pass',
      ),
    ).toBe(true);

    const revisionBefore = host.state.revision;
    await waitFor(
      () => events.some((event) => event.type === 'claimTimeout' && event.seat === 1),
      3000,
      '未收到 claimTimeout 事件',
    );
    expect(events).toContainEqual({ type: 'claimTimeout', seat: 1 });
    for (const event of events) {
      expect(Object.keys(event).sort()).toEqual(['seat', 'type']);
    }
    await waitFor(() => host.state.revision > revisionBefore);
    await waitFor(() => {
      const view = ownPrivateView(guest).view;
      return (
        view === null ||
        view.phase !== 'claim' ||
        !view.legalActions.some((action) => action.type === 'claim')
      );
    });

    await host.leave();
    await guest.leave();
  });

  it('伪造请求/畸形请求经网络返回错误码；客户端断开后大厅释放座位', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    const malformed = (await host.request(ROOM_PROTOCOL_MESSAGES.command, {
      requestId: 'bad-1',
      command: { type: 'not-real' },
    })) as RoomCommandAck;
    expectError(malformed, 'INVALID_REQUEST');
    expectError(await send(guest, { type: 'startGame' }), 'NOT_HOST');

    await guest.leave();
    await waitFor(() => host.state.seats[1]?.kind === 'empty');
    expect(publicState(host).hostSeat).toBe(0);
    await host.leave();
  });
});

describe('在线断线重连网络集成（FR-08）', () => {
  it('令牌仅本人可见；非自愿断线后同座位/手牌恢复并轮换令牌，旧令牌失效', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    await waitFor(() => host.state.seats[1]?.kind === 'human');

    const hostToken = ownReconnectToken(host);
    const guestToken = ownReconnectToken(guest);
    expect(hostToken.length).toBeGreaterThanOrEqual(32);
    expect(guestToken.length).toBeGreaterThanOrEqual(32);
    expect(hostToken).not.toBe(guestToken);
    expect(host.state.privateViews[1]?.reconnectToken).toBeUndefined();
    expect(guest.state.privateViews[0]?.reconnectToken).toBeUndefined();
    expect(JSON.stringify(host.state)).not.toContain(guestToken);

    expectOk(await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'startGame' }));
    await waitFor(() => host.state.status === 'playing' && guest.state.status === 'playing');
    await waitFor(() => ownPrivateView(guest).view?.hand.length === 13);
    const before = ownPrivateView(guest);
    expect(before.seat).toBe(1);
    expect(before.view?.seat).toBe(1);
    const handBefore = before.view!.hand;
    const roundBefore = guest.state.round;

    await guest.leave(false);
    await waitFor(
      () => host.state.seats[1]?.kind === 'human' && host.state.seats[1]?.connected === false,
    );
    const revisionAfterDrop = host.state.revision;
    expect(host.state.status).toBe('playing');
    expect(host.state.seats[1]).toMatchObject({ kind: 'human', name: '乙', connected: false });

    await expect(reconnectRoom(host.roomId, 'wrong-token')).rejects.toThrow(/重连已过期/);

    const restored = await reconnectRoom(host.roomId, guestToken);
    const after = ownPrivateView(restored);
    const rotatedToken = ownReconnectToken(restored);
    expect(after.seat).toBe(1);
    expect(after.view?.seat).toBe(1);
    expect(after.view?.hand).toEqual(handBefore);
    expect(restored.state.round).toBe(roundBefore);
    expect(rotatedToken).not.toBe(guestToken);
    expect(rotatedToken.length).toBeGreaterThanOrEqual(32);
    await waitFor(
      () =>
        host.state.revision > revisionAfterDrop &&
        host.state.seats[1]?.kind === 'human' &&
        host.state.seats[1]?.connected === true,
    );

    await expect(reconnectRoom(host.roomId, guestToken)).rejects.toThrow(/重连已过期或令牌无效/);

    await restored.leave();
    await waitFor(
      () => host.state.seats[1]?.kind === 'human' && host.state.seats[1]?.connected === false,
    );
    await expect(reconnectRoom(host.roomId, rotatedToken)).rejects.toThrow(/重连已过期/);
    expectOk(await send(host, { type: 'dissolveRoom' }));
    await waitFor(() => testServer.getRoomById(host.roomId) === undefined, 3000);
  });

  it('大厅过期释放座位并拒绝旧令牌，新玩家可补位', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    await waitFor(() => host.state.seats[1]?.kind === 'human');
    const token = ownReconnectToken(guest);
    await guest.leave(false);
    await waitFor(
      () => host.state.seats[1]?.kind === 'human' && host.state.seats[1]?.connected === false,
    );
    await waitFor(
      () => host.state.seats[1]?.kind === 'empty',
      2500,
      '大厅断线座位未在窗口过期后释放',
    );
    await expect(reconnectRoom(host.roomId, token)).rejects.toThrow(/重连已过期/);
    const replacement = await joinRoom(host.roomId, '丙');
    expect(ownPrivateView(replacement).seat).toBe(1);
    await replacement.leave();
    await host.leave();
  });

  it('对局中超过重连窗口仍可重连回原座位；无真人连接清理销毁后令牌失效', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    expectOk(await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'startGame' }));
    await waitFor(() => host.state.status === 'playing');
    expect(host.state.turnTimeoutMs).toBe(20_000);
    expect(host.state.turnDeadlineAt).toBeGreaterThan(0);
    const token = ownReconnectToken(guest);
    await guest.leave(false);
    await waitFor(
      () => host.state.seats[1]?.kind === 'human' && host.state.seats[1]?.connected === false,
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 450));
    expect(host.state.status).toBe('playing');
    expect(host.state.seats[1]).toMatchObject({ kind: 'human', connected: false });

    // FR-15：playing 阶段重连窗口到期后仍可凭令牌回到原座位。
    const restoredGuest = await reconnectRoom(host.roomId, token);
    await restoredGuest.waitForInitialState();
    expect(ownPrivateView(restoredGuest).seat).toBe(1);
    await waitFor(
      () => host.state.seats[1]?.kind === 'human' && host.state.seats[1]?.connected === true,
    );
    const rotatedToken = ownReconnectToken(restoredGuest);
    expect(rotatedToken).not.toBe(token);

    expectOk(await send(host, { type: 'dissolveRoom' }));
    await waitFor(() => testServer.getRoomById(host.roomId) === undefined, 3000);
    await expect(reconnectRoom(host.roomId, rotatedToken)).rejects.toThrow();
  });

  it('离线真人响应窗口超时自动过并广播公开 claimTimeout', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    expectOk(await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'startGame' }));
    const events: ServerEvent[] = [];
    host.onMessage(ROOM_PROTOCOL_MESSAGES.event, (payload) => {
      events.push(payload as ServerEvent);
    });
    await waitFor(() => {
      const view = ownPrivateView(host).view;
      return view?.phase === 'discard' && view.legalActions.length > 0;
    });
    const hostView = ownPrivateView(host).view!;
    const discard = hostView.legalActions.find((action) => action.type === 'discard');
    expect(discard).toBeDefined();
    expectOk(await send(host, { type: 'submitGameAction', action: discard }));
    await waitFor(() => {
      const view = ownPrivateView(guest).view;
      return view?.phase === 'claim' && view.legalActions.some((action) => action.type === 'claim');
    });
    await guest.leave(false);
    await waitFor(
      () => events.some((event) => event.type === 'claimTimeout' && event.seat === 1),
      3000,
      '离线玩家未在响应窗口超时后自动过',
    );
    await host.leave();
  });

  it('房主解散房间：非房主拒绝；双方收到 roomClosed 后房间销毁并释放房间码', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    await waitFor(() => host.state.seats[1]?.kind === 'human');
    const code = host.roomId;
    const hostEvents: ServerEvent[] = [];
    const guestEvents: ServerEvent[] = [];
    host.onMessage(ROOM_PROTOCOL_MESSAGES.event, (payload) => {
      hostEvents.push(payload as ServerEvent);
    });
    guest.onMessage(ROOM_PROTOCOL_MESSAGES.event, (payload) => {
      guestEvents.push(payload as ServerEvent);
    });
    expectError(await send(guest, { type: 'dissolveRoom' }), 'NOT_HOST');
    expectOk(await send(host, { type: 'dissolveRoom' }));
    await waitFor(
      () =>
        guestEvents.some(
          (event) => event.type === 'roomClosed' && event.reason === 'host_dissolved',
        ) && hostEvents.some((event) => event.type === 'roomClosed'),
      3000,
      '未收到 roomClosed 事件',
    );
    await waitFor(() => testServer.getRoomById(code) === undefined, 3000, '解散后房间应被销毁');
    expect(host.state.status).toBe('closed');
    expect(guest.state.status).toBe('closed');
  });
});

describe('在线规则变体网络集成（FR-13）', () => {
  it('房主可在大厅修改规则并公开同步；非房主/非法值/非大厅拒绝', async () => {
    const host = await createRoom('甲');
    const guest = await joinRoom(host.roomId, '乙');
    await waitFor(() => host.state.seats[1]?.kind === 'human');
    expect(publicState(host).ruleConfig).toEqual({ minFan: 8, allowRobbingKong: true });
    expect(host.state.ruleMinFan).toBe(8);
    expect(host.state.ruleAllowRobbingKong).toBe(true);

    expectError(
      await send(guest, {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 4, allowRobbingKong: false },
      }),
      'NOT_HOST',
    );
    expectError(
      await send(host, {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 2, allowRobbingKong: true },
      }),
      'INVALID_REQUEST',
    );

    const beforeRevision = publicState(host).revision;
    expectOk(
      await send(host, {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 4, allowRobbingKong: false },
      }),
    );
    await waitFor(() => guest.state.ruleMinFan === 4 && guest.state.ruleAllowRobbingKong === false);
    expect(publicState(host).ruleConfig).toEqual({ minFan: 4, allowRobbingKong: false });
    expect(publicState(guest).ruleConfig).toEqual({ minFan: 4, allowRobbingKong: false });
    expect(publicState(guest).revision).toBeGreaterThan(beforeRevision);

    expectOk(await send(host, { type: 'fillBot', seat: 2, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'fillBot', seat: 3, difficulty: 'easy' }));
    expectOk(await send(host, { type: 'startGame' }));
    await waitFor(() => host.state.status === 'playing');
    expectError(
      await send(host, {
        type: 'setRuleConfig',
        ruleConfig: { minFan: 0, allowRobbingKong: true },
      }),
      'INVALID_STATE',
    );
    expect(publicState(host).ruleConfig).toEqual({ minFan: 4, allowRobbingKong: false });
    host.leave();
    guest.leave();
  });
});
