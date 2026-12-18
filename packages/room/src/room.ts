import {
  DEFAULT_RULE_CONFIG,
  applyAction,
  createGame,
  getLegalActions,
  isGameRuleError,
  isValidRuleConfig,
  type Action,
  type GameEvent,
  type GameState,
  type RuleConfig,
  type SeatIndex,
} from '@mahjong/core';
import { requireValidRoomCode } from './codes';
import { RoomRuleError } from './errors';
import { assertNameNotTaken, requireValidName } from './names';
import type {
  BotDifficulty,
  RoomActionResult,
  RoomActor,
  RoomErrorCode,
  RoomEvent,
  RoomState,
  RoomSeats,
  SeatOccupant,
} from './types';
import { SEAT_INDICES, cloneJson, isSeatIndex } from './util';

function assertOpen(state: RoomState): void {
  if (state.status === 'closed') {
    throw new RoomRuleError('ROOM_CLOSED', '房间已关闭');
  }
}

function requireLobby(state: RoomState, actionName: string): void {
  if (state.status !== 'lobby') {
    throw new RoomRuleError('INVALID_STATE', `只有大厅阶段可以执行 ${actionName}`);
  }
}

function requireValidPlayerId(playerId: string): void {
  if (typeof playerId !== 'string' || playerId.trim().length === 0) {
    throw new RoomRuleError('ILLEGAL_ACTION', 'playerId 不能为空');
  }
}

function requireSeatIndex(seat: number): SeatIndex {
  if (!isSeatIndex(seat)) {
    throw new RoomRuleError('ILLEGAL_ACTION', `座位号不合法：${String(seat)}`);
  }
  return seat;
}

function requireDifficulty(difficulty: string): BotDifficulty {
  if (difficulty !== 'easy' && difficulty !== 'normal' && difficulty !== 'hard') {
    throw new RoomRuleError('ILLEGAL_ACTION', '人机难度只能是 easy、normal 或 hard');
  }
  return difficulty;
}

function findHumanSeat(state: RoomState, playerId: string): SeatIndex | null {
  for (const seat of SEAT_INDICES) {
    const occupant = state.seats[seat];
    if (occupant.kind === 'human' && occupant.playerId === playerId) {
      return seat;
    }
  }
  return null;
}

function requireHumanSeat(state: RoomState, playerId: string): SeatIndex {
  const seat = findHumanSeat(state, playerId);
  if (seat === null) {
    throw new RoomRuleError('PLAYER_NOT_FOUND', '玩家不在房间内');
  }
  return seat;
}

function requireHost(state: RoomState, playerId: string): SeatIndex {
  if (state.hostSeat === null) {
    throw new RoomRuleError('NOT_HOST', '当前房间没有房主');
  }
  const occupant = state.seats[state.hostSeat];
  if (occupant.kind !== 'human' || occupant.playerId !== playerId) {
    throw new RoomRuleError('NOT_HOST', '只有房主可以执行该操作');
  }
  return state.hostSeat;
}

function lowestConnectedHumanSeat(state: RoomState): SeatIndex | null {
  for (const seat of SEAT_INDICES) {
    const occupant = state.seats[seat];
    if (occupant.kind === 'human' && occupant.connected) {
      return seat;
    }
  }
  return null;
}

function lowestHumanSeat(state: RoomState): SeatIndex | null {
  for (const seat of SEAT_INDICES) {
    if (state.seats[seat].kind === 'human') {
      return seat;
    }
  }
  return null;
}

function ok(state: RoomState, events: RoomEvent[], gameEvents?: GameEvent[]): RoomActionResult {
  return gameEvents !== undefined ? { state, events, gameEvents } : { state, events };
}

export interface CreateRoomInput {
  code: string;
  hostPlayerId: string;
  hostName: string;
  hostSeat?: SeatIndex;
  ruleConfig?: RuleConfig;
}

export function createRoom(input: CreateRoomInput): RoomState {
  const code = requireValidRoomCode(input.code);
  requireValidPlayerId(input.hostPlayerId);
  const hostName = requireValidName(input.hostName);
  const hostSeat = requireSeatIndex(input.hostSeat ?? 0);
  if (input.ruleConfig !== undefined && !isValidRuleConfig(input.ruleConfig)) {
    throw new RoomRuleError('INVALID_RULE_CONFIG', '规则配置不合法');
  }
  const seats: RoomSeats = [
    { kind: 'empty' },
    { kind: 'empty' },
    { kind: 'empty' },
    { kind: 'empty' },
  ];
  seats[hostSeat] = {
    kind: 'human',
    playerId: input.hostPlayerId,
    name: hostName,
    connected: true,
  };
  return {
    code,
    status: 'lobby',
    hostSeat,
    seats,
    ruleConfig: { ...(input.ruleConfig ?? DEFAULT_RULE_CONFIG) },
    game: null,
    round: 0,
    nextDealerSeat: 0,
  };
}

export function joinRoom(
  state: RoomState,
  input: { playerId: string; name: string; seat: SeatIndex },
): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'joinRoom');
  requireValidPlayerId(input.playerId);
  if (findHumanSeat(state, input.playerId) !== null) {
    throw new RoomRuleError('ALREADY_SEATED', '该玩家已经在房间内');
  }
  const name = requireValidName(input.name);
  assertNameNotTaken(state.seats, name);
  const seat = requireSeatIndex(input.seat);
  if (state.seats[seat].kind !== 'empty') {
    throw new RoomRuleError('SEAT_TAKEN', '目标座位已被占用');
  }

  const next = cloneJson(state);
  next.seats[seat] = { kind: 'human', playerId: input.playerId, name, connected: true };
  return ok(next, [{ type: 'playerJoined', seat, playerId: input.playerId, name }]);
}

export function selectSeat(state: RoomState, playerId: string, seat: SeatIndex): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'selectSeat');
  const fromSeat = requireHumanSeat(state, playerId);
  const targetSeat = requireSeatIndex(seat);
  if (targetSeat === fromSeat) {
    return ok(cloneJson(state), []);
  }
  if (state.seats[targetSeat].kind !== 'empty') {
    throw new RoomRuleError('SEAT_TAKEN', '目标座位已被占用');
  }

  const next = cloneJson(state);
  const human = next.seats[fromSeat] as Extract<SeatOccupant, { kind: 'human' }>;
  next.seats[fromSeat] = { kind: 'empty' };
  next.seats[targetSeat] = { ...human };
  if (next.hostSeat === fromSeat) {
    next.hostSeat = targetSeat;
  }
  return ok(next, [{ type: 'playerMoved', playerId, fromSeat, toSeat: targetSeat }]);
}

export function renameHuman(state: RoomState, playerId: string, name: string): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'renameHuman');
  const seat = requireHumanSeat(state, playerId);
  const normalized = requireValidName(name);
  assertNameNotTaken(state.seats, normalized, seat);
  const occupant = state.seats[seat] as Extract<SeatOccupant, { kind: 'human' }>;
  if (occupant.name === normalized) {
    return ok(cloneJson(state), []);
  }

  const next = cloneJson(state);
  (next.seats[seat] as Extract<SeatOccupant, { kind: 'human' }>).name = normalized;
  return ok(next, [{ type: 'playerRenamed', seat, playerId, name: normalized }]);
}

export function fillBot(
  state: RoomState,
  actorPlayerId: string,
  seat: SeatIndex,
  difficulty: BotDifficulty,
): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'fillBot');
  requireHost(state, actorPlayerId);
  const targetSeat = requireSeatIndex(seat);
  if (state.seats[targetSeat].kind !== 'empty') {
    throw new RoomRuleError('SEAT_TAKEN', '目标座位已被占用');
  }
  const botDifficulty = requireDifficulty(difficulty);

  const next = cloneJson(state);
  next.seats[targetSeat] = {
    kind: 'bot',
    botId: `bot-${targetSeat}`,
    name: `人机${targetSeat + 1}`,
    difficulty: botDifficulty,
  };
  return ok(next, [{ type: 'botFilled', seat: targetSeat, difficulty: botDifficulty }]);
}

export function clearBot(
  state: RoomState,
  actorPlayerId: string,
  seat: SeatIndex,
): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'clearBot');
  requireHost(state, actorPlayerId);
  const targetSeat = requireSeatIndex(seat);
  const occupant = state.seats[targetSeat];
  if (occupant.kind === 'empty') {
    throw new RoomRuleError('SEAT_EMPTY', '目标座位为空座');
  }
  if (occupant.kind !== 'bot') {
    throw new RoomRuleError('ILLEGAL_ACTION', '只能清空人机座位');
  }

  const next = cloneJson(state);
  next.seats[targetSeat] = { kind: 'empty' };
  return ok(next, [{ type: 'botCleared', seat: targetSeat }]);
}

export function setBotDifficulty(
  state: RoomState,
  actorPlayerId: string,
  seat: SeatIndex,
  difficulty: BotDifficulty,
): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'setBotDifficulty');
  requireHost(state, actorPlayerId);
  const targetSeat = requireSeatIndex(seat);
  const occupant = state.seats[targetSeat];
  if (occupant.kind === 'empty') {
    throw new RoomRuleError('SEAT_EMPTY', '目标座位为空座');
  }
  if (occupant.kind !== 'bot') {
    throw new RoomRuleError('ILLEGAL_ACTION', '只能调整人机座位的难度');
  }
  const botDifficulty = requireDifficulty(difficulty);
  if (occupant.difficulty === botDifficulty) {
    return ok(cloneJson(state), []);
  }

  const next = cloneJson(state);
  next.seats[targetSeat] = {
    ...(next.seats[targetSeat] as Extract<SeatOccupant, { kind: 'bot' }>),
    difficulty: botDifficulty,
  };
  return ok(next, [{ type: 'botDifficultyChanged', seat: targetSeat, difficulty: botDifficulty }]);
}

export function setRuleConfig(
  state: RoomState,
  actorPlayerId: string,
  ruleConfig: RuleConfig,
): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'setRuleConfig');
  requireHost(state, actorPlayerId);
  if (!isValidRuleConfig(ruleConfig)) {
    throw new RoomRuleError('INVALID_RULE_CONFIG', '规则配置不合法');
  }
  const nextConfig: RuleConfig = {
    minFan: ruleConfig.minFan,
    allowMultipleWinners: false,
    allowRobbingKong: ruleConfig.allowRobbingKong,
  };
  if (
    state.ruleConfig.minFan === nextConfig.minFan &&
    state.ruleConfig.allowMultipleWinners === nextConfig.allowMultipleWinners &&
    state.ruleConfig.allowRobbingKong === nextConfig.allowRobbingKong
  ) {
    return ok(cloneJson(state), []);
  }

  const next = cloneJson(state);
  next.ruleConfig = nextConfig;
  return ok(next, [{ type: 'ruleConfigChanged', ruleConfig: { ...nextConfig } }]);
}

export function leaveRoom(state: RoomState, playerId: string): RoomActionResult {
  assertOpen(state);
  const seat = requireHumanSeat(state, playerId);
  const next = cloneJson(state);
  const events: RoomEvent[] = [];

  if (next.status === 'playing') {
    const occupant = next.seats[seat] as Extract<SeatOccupant, { kind: 'human' }>;
    if (!occupant.connected) {
      return ok(next, []);
    }
    occupant.connected = false;
    events.push({ type: 'playerConnectionChanged', seat, playerId, connected: false });
    if (next.hostSeat === seat) {
      const newHost = lowestConnectedHumanSeat(next);
      if (newHost !== null) {
        next.hostSeat = newHost;
        events.push({ type: 'hostChanged', fromSeat: seat, toSeat: newHost });
      }
    }
    return ok(next, events);
  }

  // lobby 或 settled：真正释放座位
  next.seats[seat] = { kind: 'empty' };
  events.push({ type: 'playerLeft', seat, playerId });
  if (next.hostSeat === seat) {
    const newHost = lowestConnectedHumanSeat(next) ?? lowestHumanSeat(next);
    if (newHost !== null) {
      next.hostSeat = newHost;
      events.push({ type: 'hostChanged', fromSeat: seat, toSeat: newHost });
    } else {
      next.status = 'closed';
      next.hostSeat = null;
      next.game = null;
      events.push({ type: 'roomClosed', reason: 'no-humans' });
    }
  }
  return ok(next, events);
}

export function setHumanConnected(
  state: RoomState,
  playerId: string,
  connected: boolean,
): RoomActionResult {
  assertOpen(state);
  const seat = requireHumanSeat(state, playerId);
  const occupant = state.seats[seat] as Extract<SeatOccupant, { kind: 'human' }>;
  if (occupant.connected === connected) {
    return ok(cloneJson(state), []);
  }

  const next = cloneJson(state);
  const nextOccupant = next.seats[seat] as Extract<SeatOccupant, { kind: 'human' }>;
  nextOccupant.connected = connected;
  const events: RoomEvent[] = [{ type: 'playerConnectionChanged', seat, playerId, connected }];
  if (!connected && next.hostSeat === seat) {
    const newHost = lowestConnectedHumanSeat(next);
    if (newHost !== null) {
      next.hostSeat = newHost;
      events.push({ type: 'hostChanged', fromSeat: seat, toSeat: newHost });
    }
  }
  return ok(next, events);
}

/** 房主解散房间（任意非 closed 阶段）：关闭房间并清空所有座位/牌局。 */
export function dissolveRoom(state: RoomState, actorPlayerId: string): RoomActionResult {
  assertOpen(state);
  requireHost(state, actorPlayerId);
  const next = cloneJson(state);
  next.status = 'closed';
  next.hostSeat = null;
  next.game = null;
  next.seats = [{ kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }, { kind: 'empty' }];
  return ok(next, [{ type: 'roomClosed', reason: 'host_dissolved' }]);
}

export function transferHost(
  state: RoomState,
  actorPlayerId: string,
  targetSeat: SeatIndex,
): RoomActionResult {
  assertOpen(state);
  const actorSeat = requireHost(state, actorPlayerId);
  const nextSeat = requireSeatIndex(targetSeat);
  if (nextSeat === actorSeat) {
    return ok(cloneJson(state), []);
  }
  const target = state.seats[nextSeat];
  if (target.kind !== 'human') {
    throw new RoomRuleError('ILLEGAL_ACTION', '房主只能转给另一名真人');
  }
  if (!target.connected) {
    throw new RoomRuleError('PLAYER_DISCONNECTED', '不能把房主转给离线真人');
  }

  const next = cloneJson(state);
  next.hostSeat = nextSeat;
  return ok(next, [{ type: 'hostChanged', fromSeat: actorSeat, toSeat: nextSeat }]);
}

export function startGame(state: RoomState, actorPlayerId: string, seed: number): RoomActionResult {
  assertOpen(state);
  requireLobby(state, 'startGame');
  requireHost(state, actorPlayerId);
  if (typeof seed !== 'number' || !Number.isFinite(seed) || !Number.isInteger(seed)) {
    throw new RoomRuleError('ILLEGAL_ACTION', 'seed 必须为有限整数');
  }
  if (state.seats.some((occupant) => occupant.kind === 'empty')) {
    throw new RoomRuleError('CANNOT_START', '4 个座位必须全部坐满才能开局');
  }
  if (!state.seats.some((occupant) => occupant.kind === 'human')) {
    throw new RoomRuleError('CANNOT_START', '至少需要 1 名真人才能开局');
  }

  if (!isValidRuleConfig(state.ruleConfig)) {
    throw new RoomRuleError('INVALID_RULE_CONFIG', '规则配置不合法');
  }
  const next = cloneJson(state);
  const game = createGame(next.ruleConfig, seed, next.nextDealerSeat);
  next.game = game;
  next.status = 'playing';
  next.round += 1;
  return ok(next, [{ type: 'gameStarted', round: next.round, dealerSeat: game.dealerSeat }]);
}

function applyGameActionForSeat(
  state: RoomState,
  seat: SeatIndex,
  action: Action,
): RoomActionResult {
  const next = cloneJson(state);
  let coreResult: { state: GameState; events: GameEvent[] };
  try {
    coreResult = applyAction(next.game!, seat, action);
  } catch (error) {
    if (isGameRuleError(error)) {
      throw new RoomRuleError(error.code as RoomErrorCode, error.message);
    }
    throw error;
  }
  next.game = coreResult.state;
  const events: RoomEvent[] = [];
  if (next.game.phase === 'ended') {
    if (next.game.settlement === null) {
      throw new RoomRuleError('INVALID_STATE', '牌局结束但缺少 settlement');
    }
    next.status = 'settled';
    next.nextDealerSeat = next.game.settlement.nextDealerSeat;
    events.push({
      type: 'handSettled',
      settlement: next.game.settlement,
      nextDealerSeat: next.nextDealerSeat,
    });
  }
  return { state: next, events, gameEvents: coreResult.events };
}

export function submitGameAction(
  state: RoomState,
  actor: RoomActor,
  action: Action,
): RoomActionResult {
  assertOpen(state);
  if (state.status !== 'playing' || state.game === null) {
    throw new RoomRuleError('INVALID_STATE', '当前不在牌局进行阶段');
  }

  let seat: SeatIndex;
  if (actor.kind === 'human') {
    const humanSeat = findHumanSeat(state, actor.playerId);
    if (humanSeat === null) {
      throw new RoomRuleError('NOT_YOUR_TURN', '该玩家没有座位');
    }
    const occupant = state.seats[humanSeat] as Extract<SeatOccupant, { kind: 'human' }>;
    if (!occupant.connected) {
      throw new RoomRuleError('PLAYER_DISCONNECTED', '玩家已离线，不能提交动作');
    }
    seat = humanSeat;
  } else {
    if (!isSeatIndex(actor.seat) || state.seats[actor.seat].kind !== 'bot') {
      throw new RoomRuleError('NOT_YOUR_TURN', '该座位不是人机座位');
    }
    seat = actor.seat;
  }

  return applyGameActionForSeat(state, seat, action);
}

/**
 * 服务端响应窗口超时自动过：只允许 playing/claim 中对未响应的合格座位执行 claim.pass，
 * 不要求该真人当前 connected=true；仍经 core 校验并保持既有结算收尾逻辑。
 */
export function autoPassClaim(state: RoomState, seat: SeatIndex): RoomActionResult {
  assertOpen(state);
  if (state.status !== 'playing' || state.game === null) {
    throw new RoomRuleError('INVALID_STATE', '当前不在牌局进行阶段');
  }
  if (!isSeatIndex(seat)) {
    throw new RoomRuleError('ILLEGAL_ACTION', `座位号不合法：${String(seat)}`);
  }
  if (state.game.phase !== 'claim' || state.game.pendingClaims === null) {
    throw new RoomRuleError('INVALID_STATE', '当前不在响应阶段');
  }
  const pending = state.game.pendingClaims;
  if (!pending.eligibleSeats.includes(seat)) {
    throw new RoomRuleError('NOT_YOUR_TURN', '该座位当前没有可响应动作');
  }
  if (pending.responses[seat] !== null) {
    throw new RoomRuleError('ILLEGAL_ACTION', '该座位已经提交过响应');
  }
  return applyGameActionForSeat(state, seat, { type: 'claim', claim: { kind: 'pass' } });
}

/**
 * 在线真人出牌回合超时自动打出：优先打出当前摸到的牌；若无摸牌（吃/碰后），
 * 从合法出牌动作中选取最后一张手牌打出。不要求该真人 connected=true，不自动胡/杠。
 */
export function autoDiscard(state: RoomState, seat: SeatIndex): RoomActionResult {
  assertOpen(state);
  if (state.status !== 'playing' || state.game === null) {
    throw new RoomRuleError('INVALID_STATE', '当前不在牌局进行阶段');
  }
  if (!isSeatIndex(seat)) {
    throw new RoomRuleError('ILLEGAL_ACTION', `座位号不合法：${String(seat)}`);
  }
  if (state.game.phase !== 'discard') {
    throw new RoomRuleError('INVALID_STATE', '当前不在出牌阶段');
  }
  if (state.game.currentSeat !== seat) {
    throw new RoomRuleError('NOT_YOUR_TURN', '当前不是该座位的出牌回合');
  }
  const legal = getLegalActions(state.game, seat);
  const discards = legal.filter(
    (action): action is Extract<Action, { type: 'discard' }> => action.type === 'discard',
  );
  if (discards.length === 0) {
    throw new RoomRuleError('ILLEGAL_ACTION', '当前没有可打出的牌');
  }
  const drawn = state.game.drawnTiles[seat];
  const drawnDiscard =
    drawn !== null ? discards.find((action) => action.tile === drawn) : undefined;
  const chosen = drawnDiscard ?? discards[discards.length - 1]!;
  return applyGameActionForSeat(state, seat, chosen);
}

export function returnToLobby(state: RoomState, actorPlayerId: string): RoomActionResult {
  assertOpen(state);
  if (state.status !== 'settled') {
    throw new RoomRuleError('INVALID_STATE', '只有结算阶段可以返回大厅');
  }
  requireHost(state, actorPlayerId);

  const next = cloneJson(state);
  next.game = null;
  next.status = 'lobby';
  return ok(next, [{ type: 'returnedToLobby', nextDealerSeat: next.nextDealerSeat }]);
}
