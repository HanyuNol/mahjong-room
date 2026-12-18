import { describe, expect, it } from 'vitest';
import { createRuleConfig, type Action, type SeatIndex, getLegalActions } from '@mahjong/core';
import {
  RoomRuleError,
  assertValidRoomState,
  autoDiscard,
  autoPassClaim,
  clearBot,
  createRoom,
  dissolveRoom,
  fillBot,
  isValidRoomCode,
  joinRoom,
  leaveRoom,
  normalizeRoomCode,
  renameHuman,
  returnToLobby,
  selectSeat,
  setBotDifficulty,
  setHumanConnected,
  setRuleConfig,
  startGame,
  submitGameAction,
  transferHost,
  type RoomActionResult,
  type RoomActor,
  type RoomErrorCode,
  type RoomState,
} from '../src/index';

function expectRoomError(fn: () => unknown, code: RoomErrorCode): void {
  try {
    fn();
    expect.unreachable(`应抛出 RoomRuleError(${code})`);
  } catch (error) {
    expect(error).toBeInstanceOf(RoomRuleError);
    expect((error as RoomRuleError).code).toBe(code);
  }
}

function validRoom(overrides: Partial<Parameters<typeof createRoom>[0]> = {}): RoomState {
  return createRoom({
    code: 'HJK234',
    hostPlayerId: 'p0',
    hostName: '房主',
    ...overrides,
  });
}

function checked(result: RoomActionResult): RoomActionResult {
  assertValidRoomState(result.state);
  return result;
}

function setupRoom(humanCount: number, botCount = 4 - humanCount): RoomState {
  let room = validRoom();
  for (let index = 1; index < humanCount; index += 1) {
    room = checked(
      joinRoom(room, {
        playerId: `p${index}`,
        name: `玩家${index}`,
        seat: index as SeatIndex,
      }),
    ).state;
  }
  for (let seat = humanCount; seat < humanCount + botCount; seat += 1) {
    room = checked(fillBot(room, 'p0', seat as SeatIndex, 'normal')).state;
  }
  assertValidRoomState(room);
  return room;
}

function actorForSeat(room: RoomState, seat: SeatIndex): RoomActor {
  const occupant = room.seats[seat];
  if (occupant.kind === 'human') {
    return { kind: 'human', playerId: occupant.playerId };
  }
  if (occupant.kind === 'bot') {
    return { kind: 'bot', seat };
  }
  throw new Error('空座没有 actor');
}

/** 用简单确定性策略把房间从 playing 打到 settled：能胡就胡，否则过/打第一张合法牌。 */
function playToSettled(room: RoomState): { room: RoomState; lastResult: RoomActionResult } {
  let current = room;
  let lastResult: RoomActionResult | null = null;
  for (let step = 0; step < 2000; step += 1) {
    if (current.status === 'settled') {
      return { room: current, lastResult: lastResult! };
    }
    const game = current.game;
    if (!game) throw new Error('playing 阶段缺少 game');
    let seat: SeatIndex;
    let action: Action;
    if (game.phase === 'claim') {
      const pending = game.pendingClaims;
      if (!pending) throw new Error('claim 阶段缺少 pendingClaims');
      const nextSeat = pending.eligibleSeats.find(
        (candidate) => pending.responses[candidate] === null,
      );
      if (nextSeat === undefined) throw new Error('claim 阶段没有待响应座位');
      seat = nextSeat;
      const legal = getLegalActions(game, seat);
      action = legal.find(
        (candidate) => candidate.type === 'claim' && candidate.claim.kind === 'hu',
      ) ?? {
        type: 'claim',
        claim: { kind: 'pass' },
      };
    } else {
      seat = game.currentSeat;
      const legal = getLegalActions(game, seat);
      action =
        legal.find((candidate) => candidate.type === 'selfHu') ??
        legal.find((candidate) => candidate.type === 'discard')!;
    }
    lastResult = checked(submitGameAction(current, actorForSeat(current, seat), action));
    current = lastResult.state;
  }
  throw new Error('牌局在 2000 步内未结束');
}

describe('createRoom、房间码与昵称校验', () => {
  it('创建房间：房主入座、默认规则、初始字段与规范化房间码', () => {
    const room = validRoom({ code: ' hjk234 ', hostName: '  房主  ' });
    assertValidRoomState(room);

    expect(room.code).toBe('HJK234');
    expect(room.status).toBe('lobby');
    expect(room.hostSeat).toBe(0);
    expect(room.seats[0]).toEqual({
      kind: 'human',
      playerId: 'p0',
      name: '房主',
      connected: true,
    });
    expect(room.seats.slice(1)).toEqual([{ kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }]);
    expect(room.game).toBeNull();
    expect('botCount' in room).toBe(false);
    expect(room.round).toBe(0);
    expect(room.nextDealerSeat).toBe(0);
    expect(room.ruleConfig).toMatchObject({
      minFan: 8,
      allowMultipleWinners: false,
      allowRobbingKong: true,
    });
    expect(isValidRoomCode('hjk234')).toBe(true);
    expect(normalizeRoomCode(' hjk234 ')).toBe('HJK234');
  });

  it('支持指定房主座位；房间码/昵称/座位非法时返回对应错误码', () => {
    const room = validRoom({ hostSeat: 2 });
    expect(room.hostSeat).toBe(2);
    expect(room.seats[2]?.kind).toBe('human');

    for (const code of ['ABC12', 'ABCDE0', 'ABCDEI', 'ABCDE!']) {
      expect(isValidRoomCode(code)).toBe(false);
      expectRoomError(() => validRoom({ code }), 'INVALID_ROOM_CODE');
    }
    for (const hostName of ['', '   ', 'a'.repeat(17), '坏\u0007名']) {
      expectRoomError(() => validRoom({ hostName }), 'INVALID_NAME');
    }
    expect(() => validRoom({ hostName: '甲'.repeat(16) })).not.toThrow();
    expectRoomError(() => validRoom({ hostSeat: 4 as SeatIndex }), 'ILLEGAL_ACTION');
    expectRoomError(() => validRoom({ hostPlayerId: '   ' }), 'ILLEGAL_ACTION');
  });
});

describe('大厅加入、选座与换座', () => {
  it('加入空座并广播事件；重复 playerId/重名/占座被拒绝', () => {
    const room = validRoom();
    const joined = checked(joinRoom(room, { playerId: 'p1', name: ' 同学A ', seat: 2 }));
    expect(joined.events).toEqual([
      { type: 'playerJoined', seat: 2, playerId: 'p1', name: '同学A' },
    ]);
    expect(joined.state.seats[2]).toEqual({
      kind: 'human',
      playerId: 'p1',
      name: '同学A',
      connected: true,
    });
    expect(room.seats[2]).toEqual({ kind: 'empty' });

    expectRoomError(
      () => joinRoom(joined.state, { playerId: 'p1', name: '新名字', seat: 1 }),
      'ALREADY_SEATED',
    );
    expectRoomError(
      () => joinRoom(joined.state, { playerId: 'p2', name: '同学A', seat: 1 }),
      'NAME_TAKEN',
    );
    expectRoomError(
      () => joinRoom(joined.state, { playerId: 'p2', name: '同学B', seat: 0 }),
      'SEAT_TAKEN',
    );
    expectRoomError(
      () => joinRoom(joined.state, { playerId: 'p2', name: '', seat: 1 }),
      'INVALID_NAME',
    );
  });

  it('选座/换座：原座变空、房主跟随、同座无操作、非法目标报错', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '同学A', seat: 2 })).state;

    const movedGuest = checked(selectSeat(room, 'p1', 3));
    expect(movedGuest.events).toEqual([
      { type: 'playerMoved', playerId: 'p1', fromSeat: 2, toSeat: 3 },
    ]);
    expect(movedGuest.state.seats[2]).toEqual({ kind: 'empty' });
    expect(movedGuest.state.seats[3]?.kind).toBe('human');
    expect(movedGuest.state.hostSeat).toBe(0);

    const movedHost = checked(selectSeat(movedGuest.state, 'p0', 1));
    expect(movedHost.state.hostSeat).toBe(1);
    expect(movedHost.state.seats[0]).toEqual({ kind: 'empty' });
    expect(movedHost.state.seats[1]?.kind).toBe('human');

    const sameSeat = checked(selectSeat(movedHost.state, 'p0', 1));
    expect(sameSeat.events).toEqual([]);

    expectRoomError(() => selectSeat(movedHost.state, 'p0', 3), 'SEAT_TAKEN');
    expectRoomError(() => selectSeat(movedHost.state, 'unknown', 0), 'PLAYER_NOT_FOUND');
    expectRoomError(() => selectSeat(movedHost.state, 'p0', 9 as SeatIndex), 'ILLEGAL_ACTION');
  });
});

describe('人机补位、清空与难度', () => {
  it('仅房主在大厅补/清人机与调整难度，事件与座位推导正确', () => {
    const room = validRoom();
    const filled = checked(fillBot(room, 'p0', 1, 'easy'));
    expect(filled.events).toEqual([{ type: 'botFilled', seat: 1, difficulty: 'easy' }]);
    expect(filled.state.seats[1]).toEqual({
      kind: 'bot',
      botId: 'bot-1',
      name: '人机2',
      difficulty: 'easy',
    });
    expect(filled.state.seats.filter((seat) => seat.kind === 'bot')).toHaveLength(1);

    const changed = checked(setBotDifficulty(filled.state, 'p0', 1, 'normal'));
    expect(changed.events).toEqual([
      { type: 'botDifficultyChanged', seat: 1, difficulty: 'normal' },
    ]);
    expect(changed.state.seats[1]).toMatchObject({ kind: 'bot', difficulty: 'normal' });

    const same = checked(setBotDifficulty(changed.state, 'p0', 1, 'normal'));
    expect(same.events).toEqual([]);

    const cleared = checked(clearBot(changed.state, 'p0', 1));
    expect(cleared.events).toEqual([{ type: 'botCleared', seat: 1 }]);
    expect(cleared.state.seats[1]).toEqual({ kind: 'empty' });
  });

  it('非房主、非法难度、错误目标类型与阶段外操作被拒绝', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '同学A', seat: 2 })).state;
    room = checked(fillBot(room, 'p0', 1, 'easy')).state;

    expectRoomError(() => fillBot(room, 'p1', 3, 'easy'), 'NOT_HOST');
    expectRoomError(() => clearBot(room, 'p1', 1), 'NOT_HOST');
    expectRoomError(() => setBotDifficulty(room, 'p1', 1, 'normal'), 'NOT_HOST');
    expectRoomError(() => fillBot(room, 'p0', 1, 'easy'), 'SEAT_TAKEN');
    expectRoomError(() => fillBot(room, 'p0', 0, 'easy'), 'SEAT_TAKEN');
    expectRoomError(() => fillBot(room, 'p0', 3, 'expert' as never), 'ILLEGAL_ACTION');
    expectRoomError(() => clearBot(room, 'p0', 3), 'SEAT_EMPTY');
    expectRoomError(() => clearBot(room, 'p0', 0), 'ILLEGAL_ACTION');
    expectRoomError(() => setBotDifficulty(room, 'p0', 0, 'easy'), 'ILLEGAL_ACTION');
    expectRoomError(() => setBotDifficulty(room, 'p0', 3, 'easy'), 'SEAT_EMPTY');
    expectRoomError(() => setBotDifficulty(room, 'p0', 1, 'expert' as never), 'ILLEGAL_ACTION');

    const hardRoom = checked(setBotDifficulty(room, 'p0', 1, 'hard')).state;
    expect(hardRoom.seats[1]).toMatchObject({ kind: 'bot', difficulty: 'hard' });
    const hardFilled = checked(fillBot(hardRoom, 'p0', 3, 'hard')).state;
    expect(hardFilled.seats[3]).toMatchObject({ kind: 'bot', difficulty: 'hard' });

    const playing = hardFilled;
    const started = checked(startGame(playing, 'p0', 7)).state;
    expectRoomError(() => fillBot(started, 'p0', 1, 'easy'), 'INVALID_STATE');
    expectRoomError(() => clearBot(started, 'p0', 1), 'INVALID_STATE');
  });
});

describe('startGame 开局条件与人数组合', () => {
  it.each([
    [1, 3],
    [2, 2],
    [3, 1],
    [4, 0],
  ])('真人 %i + 人机 %i 可正常开局并创建牌局', (humanCount, botCount) => {
    const room = setupRoom(humanCount, botCount);
    const started = checked(startGame(room, 'p0', 20261216));
    expect(started.state.status).toBe('playing');
    expect(started.state.round).toBe(1);
    expect(started.state.game?.phase).toBe('discard');
    expect(started.state.game?.dealerSeat).toBe(0);
    expect(started.state.nextDealerSeat).toBe(0);
    expect(started.events).toEqual([{ type: 'gameStarted', round: 1, dealerSeat: 0 }]);
    expect(started.state.seats.filter((seat) => seat.kind === 'bot')).toHaveLength(botCount);
  });

  it('未坐满、非房主、非法 seed 与非大厅阶段被拒绝', () => {
    let room = validRoom();
    room = checked(fillBot(room, 'p0', 1, 'easy')).state;
    room = checked(fillBot(room, 'p0', 2, 'easy')).state;
    // 座位 3 仍为空
    expectRoomError(() => startGame(room, 'p0', 1), 'CANNOT_START');
    expectRoomError(() => startGame(validRoom(), 'p0', 1), 'CANNOT_START');

    const full = checked(fillBot(room, 'p0', 3, 'easy')).state;
    expectRoomError(() => startGame(full, 'someone', 1), 'NOT_HOST');
    expectRoomError(() => startGame(full, 'p0', Number.NaN), 'ILLEGAL_ACTION');
    expectRoomError(() => startGame(full, 'p0', 1.5), 'ILLEGAL_ACTION');
    expectRoomError(() => startGame(full, 'p0', Number.POSITIVE_INFINITY), 'ILLEGAL_ACTION');

    const started = checked(startGame(full, 'p0', 5)).state;
    expectRoomError(() => startGame(started, 'p0', 6), 'INVALID_STATE');
  });
});

describe('阶段锁定与房间关闭', () => {
  it('playing 阶段禁止大厅操作，lobby 阶段禁止牌局动作/返回大厅', () => {
    const lobby = setupRoom(2, 2);
    expectRoomError(
      () => submitGameAction(lobby, { kind: 'human', playerId: 'p0' }, { type: 'selfHu' }),
      'INVALID_STATE',
    );
    expectRoomError(() => returnToLobby(lobby, 'p0'), 'INVALID_STATE');

    const playing = checked(startGame(lobby, 'p0', 9)).state;
    const before = JSON.stringify(playing);
    expectRoomError(
      () => joinRoom(playing, { playerId: 'p9', name: '新人', seat: 0 }),
      'INVALID_STATE',
    );
    expectRoomError(() => selectSeat(playing, 'p1', 0), 'INVALID_STATE');
    expectRoomError(() => fillBot(playing, 'p0', 0, 'easy'), 'INVALID_STATE');
    expectRoomError(() => setBotDifficulty(playing, 'p0', 2, 'easy'), 'INVALID_STATE');
    expectRoomError(() => clearBot(playing, 'p0', 2), 'INVALID_STATE');
    expectRoomError(() => startGame(playing, 'p0', 10), 'INVALID_STATE');
    expectRoomError(() => returnToLobby(playing, 'p0'), 'INVALID_STATE');
    expect(JSON.stringify(playing)).toBe(before);
  });

  it('最后一名真人离开后房间关闭，closed 状态拒绝所有修改命令', () => {
    let room = validRoom();
    room = checked(fillBot(room, 'p0', 1, 'easy')).state;
    const closed = checked(leaveRoom(room, 'p0'));
    expect(closed.events).toEqual([
      { type: 'playerLeft', seat: 0, playerId: 'p0' },
      { type: 'roomClosed', reason: 'no-humans' },
    ]);
    expect(closed.state.status).toBe('closed');
    expect(closed.state.hostSeat).toBeNull();
    expect(closed.state.game).toBeNull();
    assertValidRoomState(closed.state);

    expectRoomError(
      () => joinRoom(closed.state, { playerId: 'p1', name: '新玩家', seat: 0 }),
      'ROOM_CLOSED',
    );
    expectRoomError(() => transferHost(closed.state, 'p0', 1), 'ROOM_CLOSED');
    expectRoomError(() => returnToLobby(closed.state, 'p0'), 'ROOM_CLOSED');
    expectRoomError(
      () => submitGameAction(closed.state, { kind: 'bot', seat: 1 }, { type: 'selfHu' }),
      'ROOM_CLOSED',
    );
    expectRoomError(() => selectSeat(closed.state, 'p0', 0), 'ROOM_CLOSED');
    expectRoomError(() => fillBot(closed.state, 'p0', 0, 'easy'), 'ROOM_CLOSED');
    expectRoomError(() => clearBot(closed.state, 'p0', 1), 'ROOM_CLOSED');
    expectRoomError(() => setBotDifficulty(closed.state, 'p0', 1, 'normal'), 'ROOM_CLOSED');
    expectRoomError(() => startGame(closed.state, 'p0', 1), 'ROOM_CLOSED');
    expectRoomError(() => leaveRoom(closed.state, 'p0'), 'ROOM_CLOSED');
    expectRoomError(() => setHumanConnected(closed.state, 'p0', true), 'ROOM_CLOSED');
  });
});

describe('submitGameAction、结算流转与完整对局', () => {
  it('人类/人机 actor 映射到座位并委托 core，错误码正确透传', () => {
    const room = checked(startGame(setupRoom(1, 3), 'p0', 42)).state;
    const game = room.game!;
    const legal = getLegalActions(game, 0);
    const discard = legal.find((action) => action.type === 'discard')!;
    const before = JSON.stringify(room);

    const result = checked(submitGameAction(room, { kind: 'human', playerId: 'p0' }, discard));
    expect(result.state.status).toBe('playing');
    expect(result.state.game?.actionSeq).toBe(1);
    expect(result.gameEvents?.length).toBeGreaterThan(0);
    expect(result.gameEvents).toContainEqual({
      type: 'discarded',
      seat: 0,
      tile: discard.type === 'discard' ? discard.tile : '',
      visibleTo: 'public',
    });
    for (const event of result.gameEvents ?? []) {
      expect(event.visibleTo === 'public' || Array.isArray(event.visibleTo)).toBe(true);
    }
    expect(JSON.stringify(room)).toBe(before);

    expectRoomError(
      () => submitGameAction(room, { kind: 'human', playerId: 'ghost' }, discard),
      'NOT_YOUR_TURN',
    );
    expectRoomError(
      () => submitGameAction(room, { kind: 'bot', seat: 0 }, discard),
      'NOT_YOUR_TURN',
    );
    expectRoomError(
      () => submitGameAction(room, { kind: 'human', playerId: 'p0' }, { type: 'selfHu' }),
      'ILLEGAL_ACTION',
    );
    // 座位 0 已出牌；若进入响应阶段先让所有响应者过，轮到下家后座位 0 再次行动会被 core 拒绝。
    let afterDiscard = result.state;
    while (afterDiscard.game?.phase === 'claim') {
      const pending = afterDiscard.game.pendingClaims!;
      const responder = pending.eligibleSeats.find(
        (candidate) => pending.responses[candidate] === null,
      );
      if (responder === undefined) break;
      afterDiscard = checked(
        submitGameAction(afterDiscard, actorForSeat(afterDiscard, responder), {
          type: 'claim',
          claim: { kind: 'pass' },
        }),
      ).state;
    }
    expect(afterDiscard.game?.phase).not.toBe('claim');
    if (afterDiscard.game?.phase === 'discard') {
      expectRoomError(
        () => submitGameAction(afterDiscard, { kind: 'human', playerId: 'p0' }, discard),
        'NOT_YOUR_TURN',
      );
    }

    const disconnected = checked(setHumanConnected(room, 'p0', false)).state;
    expectRoomError(
      () => submitGameAction(disconnected, { kind: 'human', playerId: 'p0' }, discard),
      'PLAYER_DISCONNECTED',
    );
  });

  it('牌局结束自动进入 settled，handSettled 与 nextDealerSeat 一致', () => {
    const room = checked(startGame(setupRoom(1, 3), 'p0', 2026)).state;
    const { room: settled, lastResult } = playToSettled(room);

    expect(settled.status).toBe('settled');
    expect(settled.round).toBe(1);
    expect(settled.game?.phase).toBe('ended');
    expect(settled.game?.settlement).not.toBeNull();
    expect(settled.nextDealerSeat).toBe(settled.game!.settlement!.nextDealerSeat);
    expect(settled.nextDealerSeat).toBe(1);
    const handSettled = lastResult.events.find((event) => event.type === 'handSettled');
    expect(handSettled).toEqual({
      type: 'handSettled',
      settlement: settled.game!.settlement,
      nextDealerSeat: 1,
    });
    expect(lastResult.gameEvents?.some((event) => event.type === 'handEnded')).toBe(true);
    assertValidRoomState(settled);

    expectRoomError(
      () => submitGameAction(settled, { kind: 'human', playerId: 'p0' }, { type: 'selfHu' }),
      'INVALID_STATE',
    );
    expectRoomError(
      () => joinRoom(settled, { playerId: 'p9', name: '新人', seat: 0 }),
      'INVALID_STATE',
    );
  });

  it('returnToLobby 后保留座位并开始第二局，庄家按结算轮换', () => {
    let room = checked(startGame(setupRoom(2, 2), 'p0', 101)).state;
    expect(room.game?.dealerSeat).toBe(0);
    const first = playToSettled(room);
    room = first.room;
    expect(room.status).toBe('settled');
    expect(room.nextDealerSeat).toBe(1);

    expectRoomError(() => returnToLobby(room, 'p1'), 'NOT_HOST');
    const lobbyResult = checked(returnToLobby(room, 'p0'));
    room = lobbyResult.state;
    expect(lobbyResult.events).toEqual([{ type: 'returnedToLobby', nextDealerSeat: 1 }]);
    expect(room.status).toBe('lobby');
    expect(room.game).toBeNull();
    expect(room.round).toBe(1);
    expect(room.nextDealerSeat).toBe(1);
    expect(room.hostSeat).toBe(0);
    expect(room.seats.filter((seat) => seat.kind === 'human')).toHaveLength(2);

    // 回大厅后可调整人机/换座
    room = checked(clearBot(room, 'p0', 2)).state;
    room = checked(fillBot(room, 'p0', 2, 'easy')).state;
    const secondStart = checked(startGame(room, 'p0', 202));
    room = secondStart.state;
    expect(room.round).toBe(2);
    expect(room.status).toBe('playing');
    expect(room.game?.dealerSeat).toBe(1);
    expect(room.nextDealerSeat).toBe(1);
    expect(secondStart.events).toEqual([{ type: 'gameStarted', round: 2, dealerSeat: 1 }]);

    const secondEnd = playToSettled(room);
    expect(secondEnd.room.status).toBe('settled');
    expect(secondEnd.room.nextDealerSeat).toBe(2);
    assertValidRoomState(secondEnd.room);
  });
});

describe('离开、断线与房主自动转交', () => {
  it('大厅/结算离开：房主转给最小座位号真人，无其他真人时关闭', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '同学A', seat: 3 })).state;
    room = checked(joinRoom(room, { playerId: 'p2', name: '同学B', seat: 1 })).state;

    const leftGuest = checked(leaveRoom(room, 'p2'));
    expect(leftGuest.events).toEqual([{ type: 'playerLeft', seat: 1, playerId: 'p2' }]);
    expect(leftGuest.state.hostSeat).toBe(0);

    const hostLeft = checked(leaveRoom(leftGuest.state, 'p0'));
    expect(hostLeft.events).toEqual([
      { type: 'playerLeft', seat: 0, playerId: 'p0' },
      { type: 'hostChanged', fromSeat: 0, toSeat: 3 },
    ]);
    expect(hostLeft.state.seats[0]).toEqual({ kind: 'empty' });
    expect(hostLeft.state.hostSeat).toBe(3);

    const lastLeft = checked(leaveRoom(hostLeft.state, 'p1'));
    expect(lastLeft.state.status).toBe('closed');
    expect(lastLeft.state.hostSeat).toBeNull();
    expect(lastLeft.events.at(-1)).toEqual({ type: 'roomClosed', reason: 'no-humans' });
  });

  it('playing 离开视为断线：保留座位并置离线，有其他在线真人时转交房主', () => {
    const room = checked(startGame(setupRoom(2, 2), 'p0', 55)).state;
    const left = checked(leaveRoom(room, 'p0'));
    expect(left.state.status).toBe('playing');
    expect(left.state.game).toEqual(room.game);
    expect(left.state.seats[0]).toMatchObject({
      kind: 'human',
      playerId: 'p0',
      connected: false,
    });
    expect(left.state.hostSeat).toBe(1);
    expect(left.events).toEqual([
      { type: 'playerConnectionChanged', seat: 0, playerId: 'p0', connected: false },
      { type: 'hostChanged', fromSeat: 0, toSeat: 1 },
    ]);

    const repeated = checked(leaveRoom(left.state, 'p0'));
    expect(repeated.events).toEqual([]);
    expect(repeated.state.seats[0]).toMatchObject({ connected: false });

    const reconnected = checked(setHumanConnected(left.state, 'p0', true));
    expect(reconnected.state.seats[0]).toMatchObject({ connected: true });
    expect(reconnected.state.hostSeat).toBe(1);
    expect(reconnected.events).toEqual([
      { type: 'playerConnectionChanged', seat: 0, playerId: 'p0', connected: true },
    ]);
    const repeatedConnect = checked(setHumanConnected(reconnected.state, 'p0', true));
    expect(repeatedConnect.events).toEqual([]);
  });

  it('playing 中仅剩一名真人时房主离线保留房主身份等待重连', () => {
    const room = checked(startGame(setupRoom(1, 3), 'p0', 77)).state;
    const left = checked(leaveRoom(room, 'p0'));
    expect(left.state.seats[0]).toMatchObject({ kind: 'human', connected: false });
    expect(left.state.hostSeat).toBe(0);
    expect(left.events).toEqual([
      { type: 'playerConnectionChanged', seat: 0, playerId: 'p0', connected: false },
    ]);

    const back = checked(setHumanConnected(left.state, 'p0', true));
    expect(back.state.hostSeat).toBe(0);
    expect(back.events).toEqual([
      { type: 'playerConnectionChanged', seat: 0, playerId: 'p0', connected: true },
    ]);
    expectRoomError(() => leaveRoom(room, 'ghost'), 'PLAYER_NOT_FOUND');
  });

  it('settled 中离开释放座位并转交/关闭，大厅管理命令仍被锁定', () => {
    const playing = checked(startGame(setupRoom(2, 2), 'p0', 321)).state;
    const settled = playToSettled(playing).room;
    expectRoomError(
      () => joinRoom(settled, { playerId: 'p9', name: '新人', seat: 0 }),
      'INVALID_STATE',
    );
    expectRoomError(() => fillBot(settled, 'p0', 0, 'easy'), 'INVALID_STATE');
    expectRoomError(() => selectSeat(settled, 'p1', 0), 'INVALID_STATE');
    expectRoomError(() => clearBot(settled, 'p0', 2), 'INVALID_STATE');
    expectRoomError(() => setBotDifficulty(settled, 'p0', 2, 'easy'), 'INVALID_STATE');
    expectRoomError(() => startGame(settled, 'p0', 1), 'INVALID_STATE');
    expectRoomError(
      () => submitGameAction(settled, { kind: 'human', playerId: 'p0' }, { type: 'selfHu' }),
      'INVALID_STATE',
    );

    const guestLeft = checked(leaveRoom(settled, 'p1'));
    expect(guestLeft.state.status).toBe('settled');
    expect(guestLeft.state.seats[1]).toEqual({ kind: 'empty' });
    expect(guestLeft.state.hostSeat).toBe(0);
    expect(guestLeft.state.game).toEqual(settled.game);

    const hostLeft = checked(leaveRoom(guestLeft.state, 'p0'));
    expect(hostLeft.state.status).toBe('closed');
    expect(hostLeft.state.hostSeat).toBeNull();
    expect(hostLeft.state.game).toBeNull();
  });

  it('settled 中房主离开：转交房主给剩余在线真人，新房主可回大厅', () => {
    const playing = checked(startGame(setupRoom(2, 2), 'p0', 322)).state;
    const settled = playToSettled(playing).room;
    const hostLeft = checked(leaveRoom(settled, 'p0'));
    expect(hostLeft.state.status).toBe('settled');
    expect(hostLeft.state.hostSeat).toBe(1);
    expect(hostLeft.state.seats[0]).toEqual({ kind: 'empty' });
    expect(hostLeft.state.game).toEqual(settled.game);
    expect(hostLeft.events).toEqual([
      { type: 'playerLeft', seat: 0, playerId: 'p0' },
      { type: 'hostChanged', fromSeat: 0, toSeat: 1 },
    ]);
    expectRoomError(() => returnToLobby(hostLeft.state, 'p0'), 'NOT_HOST');
    const lobby = checked(returnToLobby(hostLeft.state, 'p1'));
    expect(lobby.state.status).toBe('lobby');
    expect(lobby.state.hostSeat).toBe(1);
  });
});

describe('房主手动转移 transferHost', () => {
  it('大厅中房主可转给其他在线真人并可转回，权限随之切换', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '同学A', seat: 2 })).state;
    const beforeSeats = JSON.stringify(room.seats);

    const transferred = checked(transferHost(room, 'p0', 2));
    expect(transferred.events).toEqual([{ type: 'hostChanged', fromSeat: 0, toSeat: 2 }]);
    expect(transferred.state.hostSeat).toBe(2);
    expect(JSON.stringify(transferred.state.seats)).toBe(beforeSeats);
    expect(transferred.state.game).toBeNull();

    expectRoomError(() => fillBot(transferred.state, 'p0', 1, 'easy'), 'NOT_HOST');
    const filled = checked(fillBot(transferred.state, 'p1', 1, 'easy'));
    expect(filled.state.seats[1]?.kind).toBe('bot');

    const same = checked(transferHost(filled.state, 'p1', 2));
    expect(same.events).toEqual([]);

    const back = checked(transferHost(filled.state, 'p1', 0));
    expect(back.state.hostSeat).toBe(0);
    expect(back.events).toEqual([{ type: 'hostChanged', fromSeat: 2, toSeat: 0 }]);
  });

  it('playing 中可手动转移；目标为空/人机/离线、非房主、非法座位被拒绝', () => {
    const playing = checked(startGame(setupRoom(2, 2), 'p0', 123)).state;
    const switched = checked(transferHost(playing, 'p0', 1));
    expect(switched.state.hostSeat).toBe(1);
    expect(switched.state.game).toEqual(playing.game);
    expect(switched.events).toEqual([{ type: 'hostChanged', fromSeat: 0, toSeat: 1 }]);

    expectRoomError(() => transferHost(playing, 'p1', 0), 'NOT_HOST');
    expectRoomError(() => transferHost(playing, 'p0', 2), 'ILLEGAL_ACTION');
    expectRoomError(() => transferHost(playing, 'p0', 7 as SeatIndex), 'ILLEGAL_ACTION');

    const offline = checked(setHumanConnected(playing, 'p1', false)).state;
    expectRoomError(() => transferHost(offline, 'p0', 1), 'PLAYER_DISCONNECTED');

    // settled 中也允许手动转移
    const ended = playToSettled(playing).room;
    const movedInSettled = checked(transferHost(ended, 'p0', 1));
    expect(movedInSettled.state.hostSeat).toBe(1);
    expect(movedInSettled.state.status).toBe('settled');
    expectRoomError(() => returnToLobby(movedInSettled.state, 'p0'), 'NOT_HOST');
    const lobbyByNewHost = checked(returnToLobby(movedInSettled.state, 'p1'));
    expect(lobbyByNewHost.state.status).toBe('lobby');
  });
});

describe('大厅昵称修改 renameHuman', () => {
  it('大厅中真人可改名：trim 规范化、产出事件且其他状态不变', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '同学A', seat: 2 })).state;
    room = checked(fillBot(room, 'p0', 1, 'easy')).state;
    const beforeSeats = JSON.stringify(room.seats);

    const renamed = checked(renameHuman(room, 'p0', '  新名字  '));
    expect(renamed.events).toEqual([
      { type: 'playerRenamed', seat: 0, playerId: 'p0', name: '新名字' },
    ]);
    expect(renamed.state.seats[0]).toEqual({
      kind: 'human',
      playerId: 'p0',
      name: '新名字',
      connected: true,
    });
    expect(renamed.state.seats[1]).toEqual(room.seats[1]);
    expect(renamed.state.seats[2]).toEqual(room.seats[2]);
    expect(renamed.state.hostSeat).toBe(0);
    expect(renamed.state.status).toBe('lobby');
    expect(renamed.state.game).toBeNull();
    expect(renamed.state.round).toBe(room.round);
    expect(renamed.state.nextDealerSeat).toBe(room.nextDealerSeat);
    expect(JSON.stringify(room.seats), '输入房间状态不应被原地修改').toBe(beforeSeats);
  });

  it('同名无操作，非法昵称/重名/未知玩家被拒绝', () => {
    const room = setupRoom(2, 2);
    const same = checked(renameHuman(room, 'p0', ' 房主 '));
    expect(same.events).toEqual([]);
    expect(same.state.seats[0]).toMatchObject({ kind: 'human', name: '房主' });

    expectRoomError(() => renameHuman(room, 'p0', '  '), 'INVALID_NAME');
    expectRoomError(() => renameHuman(room, 'p0', '一'.repeat(17)), 'INVALID_NAME');
    expectRoomError(() => renameHuman(room, 'p0', '坏\u0001名'), 'INVALID_NAME');
    expectRoomError(() => renameHuman(room, 'p0', '玩家1'), 'NAME_TAKEN');
    expectRoomError(() => renameHuman(room, 'ghost', '新名字'), 'PLAYER_NOT_FOUND');

    const renamedGuest = checked(renameHuman(room, 'p1', '新房主'));
    expect(renamedGuest.state.seats[1]).toMatchObject({ kind: 'human', name: '新房主' });
    expect(renamedGuest.state.hostSeat).toBe(0);
  });

  it('非大厅与已关闭房间拒绝改名；回大厅后可再改', () => {
    const playing = checked(startGame(setupRoom(1, 3), 'p0', 7)).state;
    expectRoomError(() => renameHuman(playing, 'p0', '新名字'), 'INVALID_STATE');

    const settled = playToSettled(playing).room;
    expectRoomError(() => renameHuman(settled, 'p0', '新名字'), 'INVALID_STATE');

    const lobby = checked(returnToLobby(settled, 'p0')).state;
    const renamed = checked(renameHuman(lobby, 'p0', '新名字'));
    expect(renamed.state.seats[0]).toMatchObject({ kind: 'human', name: '新名字' });

    const closed = checked(leaveRoom(renamed.state, 'p0')).state;
    expect(closed.status).toBe('closed');
    expectRoomError(() => renameHuman(closed, 'p0', '再改'), 'ROOM_CLOSED');
  });
});

function findClaimForHumanResponder(): { room: RoomState; seat: SeatIndex } {
  for (let seed = 1; seed <= 120; seed += 1) {
    let room = checked(startGame(setupRoom(2, 2), 'p0', seed)).state;
    for (let step = 0; step < 120; step += 1) {
      if (room.status === 'settled') break;
      const game = room.game;
      if (!game) break;
      if (game.phase === 'claim') {
        const pending = game.pendingClaims!;
        const humanSeat = pending.eligibleSeats.find((seat) => {
          const occupant = room.seats[seat];
          return occupant.kind === 'human' && pending.responses[seat] === null;
        });
        if (humanSeat !== undefined) {
          return { room, seat: humanSeat };
        }
        const responder = pending.eligibleSeats.find(
          (candidate) => pending.responses[candidate] === null,
        );
        if (responder === undefined) break;
        room = checked(
          submitGameAction(room, actorForSeat(room, responder), {
            type: 'claim',
            claim: { kind: 'pass' },
          }),
        ).state;
        continue;
      }
      if (game.phase !== 'discard') break;
      const seat = game.currentSeat;
      const legal = getLegalActions(game, seat);
      const discard = legal.find((action) => action.type === 'discard');
      if (discard === undefined) break;
      room = checked(submitGameAction(room, actorForSeat(room, seat), discard)).state;
    }
  }
  throw new Error('未找到含真人响应者的响应窗口');
}

describe('大厅断线保留、房主解散与响应超时自动过（FR-08）', () => {
  it('大厅断线保留座位并转移房主，重连恢复在线且原房主不自动拿回房主；全部离线房间保持未关闭', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '同学', seat: 2 })).state;
    const offlineHost = checked(setHumanConnected(room, 'p0', false));
    expect(offlineHost.state.status).toBe('lobby');
    expect(offlineHost.state.seats[0]).toMatchObject({ kind: 'human', connected: false });
    expect(offlineHost.state.hostSeat).toBe(2);
    expect(offlineHost.events).toEqual([
      { type: 'playerConnectionChanged', seat: 0, playerId: 'p0', connected: false },
      { type: 'hostChanged', fromSeat: 0, toSeat: 2 },
    ]);
    expectRoomError(() => transferHost(offlineHost.state, 'p0', 2), 'NOT_HOST');

    const back = checked(setHumanConnected(offlineHost.state, 'p0', true));
    expect(back.state.seats[0]).toMatchObject({ connected: true });
    expect(back.state.hostSeat).toBe(2);
    expect(back.state.status).toBe('lobby');

    const allOffline = checked(setHumanConnected(back.state, 'p1', false)).state;
    expect(allOffline.status).toBe('lobby');
    expect(allOffline.seats[2]).toMatchObject({ connected: false });
    assertValidRoomState(allOffline);
    const same = checked(setHumanConnected(allOffline, 'p1', false));
    expect(same.events).toEqual([]);
  });

  it('dissolveRoom：房主可在大厅/进行中/结算解散，非房主与已关闭拒绝且不修改入参', () => {
    const lobby = setupRoom(2, 2);
    const before = JSON.stringify(lobby);
    const closedLobby = checked(dissolveRoom(lobby, 'p0'));
    expect(closedLobby.state.status).toBe('closed');
    expect(closedLobby.state.hostSeat).toBeNull();
    expect(closedLobby.state.game).toBeNull();
    expect(closedLobby.state.seats).toEqual([
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
      { kind: 'empty' },
    ]);
    expect(closedLobby.events).toEqual([{ type: 'roomClosed', reason: 'host_dissolved' }]);
    expect(JSON.stringify(lobby)).toBe(before);
    expectRoomError(() => dissolveRoom(lobby, 'p1'), 'NOT_HOST');
    expectRoomError(() => dissolveRoom(lobby, 'ghost'), 'NOT_HOST');
    expectRoomError(() => dissolveRoom(closedLobby.state, 'p0'), 'ROOM_CLOSED');

    const playing = checked(startGame(lobby, 'p0', 9)).state;
    expect(checked(dissolveRoom(playing, 'p0')).state.status).toBe('closed');
    const settled = playToSettled(playing).room;
    expect(checked(dissolveRoom(settled, 'p0')).state.status).toBe('closed');
  });

  it('autoPassClaim 允许离线合格真人超时过，仍校验阶段/座位/重复响应', () => {
    const found = findClaimForHumanResponder();
    const occupant = found.room.seats[found.seat];
    if (occupant.kind !== 'human') throw new Error('expected human seat');
    const offline = checked(setHumanConnected(found.room, occupant.playerId, false)).state;
    const passed = checked(autoPassClaim(offline, found.seat));
    expect(passed.events.length + (passed.gameEvents?.length ?? 0)).toBeGreaterThanOrEqual(0);
    assertValidRoomState(passed.state);
    const pending = passed.state.game?.pendingClaims;
    if (pending && pending.eligibleSeats.includes(found.seat)) {
      expect(pending.responses[found.seat]).not.toBeNull();
      expectRoomError(() => autoPassClaim(passed.state, found.seat), 'ILLEGAL_ACTION');
    }
    expectRoomError(() => autoPassClaim(found.room, 9 as SeatIndex), 'ILLEGAL_ACTION');

    const discardPhase = checked(startGame(setupRoom(1, 3), 'p0', 42)).state;
    expectRoomError(() => autoPassClaim(discardPhase, 0), 'INVALID_STATE');
    expectRoomError(() => autoPassClaim(offline, 1 as SeatIndex), 'NOT_YOUR_TURN');
  });

  it('autoDiscard 优先打摸到的牌，无摸牌时打出一张合法手牌，离线真人也可执行', () => {
    const playing = checked(startGame(setupRoom(1, 3), 'p0', 42)).state;
    const drawn = playing.game!.drawnTiles[0]!;
    expect(drawn).not.toBeNull();
    const offline = checked(setHumanConnected(playing, 'p0', false)).state;
    const auto = checked(autoDiscard(offline, 0));
    expect(auto.state.game!.discards.at(-1)?.tile).toBe(drawn);
    assertValidRoomState(auto.state);
    expectRoomError(() => autoDiscard(offline, 1 as SeatIndex), 'NOT_YOUR_TURN');
    expectRoomError(() => autoDiscard(offline, 9 as SeatIndex), 'ILLEGAL_ACTION');

    // 吃/碰后没有摸牌：手牌 14-3m 张全在 hands，自动打出合法出牌动作中的最后一张。
    const noDrawn = JSON.parse(JSON.stringify(playing)) as RoomState;
    const game = noDrawn.game!;
    game.hands[0] = [...game.hands[0]!, game.drawnTiles[0]!];
    game.drawnTiles[0] = null;
    game.drawSources[0] = null;
    assertValidRoomState(noDrawn);
    const legalDiscards = getLegalActions(game, 0).filter((action) => action.type === 'discard');
    const expected = legalDiscards[legalDiscards.length - 1]!.tile;
    const fallback = checked(autoDiscard(noDrawn, 0));
    expect(fallback.state.game!.discards.at(-1)?.tile).toBe(expected);

    const claimState = findClaimForHumanResponder().room;
    expectRoomError(() => autoDiscard(claimState, 0), 'INVALID_STATE');
  });
});

describe('规则变体 setRuleConfig（FR-13）', () => {
  it('createRoom 接受合法规则预设，拒绝非法配置并保持不变量', () => {
    const casual = createRuleConfig('casual', { allowRobbingKong: false });
    const room = validRoom({ ruleConfig: casual });
    assertValidRoomState(room);
    expect(room.ruleConfig).toEqual(casual);
    expectRoomError(
      () => validRoom({ ruleConfig: { ...casual, minFan: 2 } }),
      'INVALID_RULE_CONFIG',
    );
    expectRoomError(
      () => validRoom({ ruleConfig: { ...casual, allowMultipleWinners: true } }),
      'INVALID_RULE_CONFIG',
    );

    const invalidState = { ...room, ruleConfig: { ...room.ruleConfig, minFan: 6 } };
    expect(() => assertValidRoomState(invalidState)).toThrow('规则配置不合法');
  });

  it('仅房主在大厅可修改规则；事件、无操作与权限/阶段/非法值校验正确', () => {
    let room = validRoom();
    room = checked(joinRoom(room, { playerId: 'p1', name: '玩家1', seat: 1 })).state;
    const before = JSON.stringify(room);
    const casual = createRuleConfig('casual');

    expectRoomError(() => setRuleConfig(room, 'p1', casual), 'NOT_HOST');
    expectRoomError(() => setRuleConfig(room, 'ghost', casual), 'NOT_HOST');
    expectRoomError(
      () => setRuleConfig(room, 'p0', { ...casual, minFan: 6 }),
      'INVALID_RULE_CONFIG',
    );
    expect(JSON.stringify(room)).toBe(before);

    const same = checked(setRuleConfig(room, 'p0', createRuleConfig('standard')));
    expect(same.events).toEqual([]);
    expect(same.state.ruleConfig).toEqual(room.ruleConfig);

    const changed = checked(setRuleConfig(room, 'p0', casual));
    expect(changed.state.ruleConfig).toEqual(casual);
    expect(changed.events).toEqual([{ type: 'ruleConfigChanged', ruleConfig: casual }]);
    expect(JSON.stringify(room)).toBe(before);

    const playing = checked(startGame(setupRoom(1, 3), 'p0', 17)).state;
    expectRoomError(() => setRuleConfig(playing, 'p0', casual), 'INVALID_STATE');
    const settled = playToSettled(playing).room;
    expectRoomError(() => setRuleConfig(settled, 'p0', casual), 'INVALID_STATE');
    expectRoomError(() => setRuleConfig(closedRoom(), 'p0', casual), 'ROOM_CLOSED');
  });

  it('新规则用于下一局，返回大厅保留并允许跨局切换', () => {
    const casual = createRuleConfig('casual', { allowRobbingKong: false });
    const open = createRuleConfig('open');
    const full = setupRoom(1, 3);
    const withCasual = checked(setRuleConfig(full, 'p0', casual)).state;
    const started = checked(startGame(withCasual, 'p0', 123));
    expect(started.state.ruleConfig).toEqual(casual);
    expect(started.state.game?.config).toEqual(casual);
    expect(started.state.round).toBe(1);
    assertValidRoomState(started.state);

    const settled = playToSettled(started.state).room;
    const lobby = checked(returnToLobby(settled, 'p0')).state;
    expect(lobby.ruleConfig).toEqual(casual);
    expect(lobby.status).toBe('lobby');

    const withOpen = checked(setRuleConfig(lobby, 'p0', open)).state;
    const next = checked(startGame(withOpen, 'p0', 456));
    expect(next.state.game?.config).toEqual(open);
    expect(next.state.round).toBe(2);
    expect(next.state.ruleConfig).toEqual(open);
  });
});

function closedRoom(): RoomState {
  return checked(dissolveRoom(validRoom(), 'p0')).state;
}
