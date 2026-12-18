import { getPlayerView, type Action, type PlayerView, type SeatIndex } from '@mahjong/core';
import { fallbackAction, type BotRequest, type BotResponse } from '@mahjong/ai';
import {
  RoomRuleError,
  clearBot as roomClearBot,
  createRoom,
  fillBot as roomFillBot,
  renameHuman as roomRenameHuman,
  returnToLobby as roomReturnToLobby,
  selectSeat as roomSelectSeat,
  setBotDifficulty as roomSetBotDifficulty,
  setRuleConfig as roomSetRuleConfig,
  startGame as roomStartGame,
  submitGameAction as roomSubmitGameAction,
  type BotDifficulty,
  type RoomState,
  type SeatOccupant,
} from '@mahjong/room';
import {
  BOT_DEADLINE_MS,
  DEFAULT_BOT_DELAY_MAX_MS,
  DEFAULT_BOT_DELAY_MIN_MS,
  DEFAULT_BOT_TIMEOUT_MS,
  LOCAL_HUMAN_ID,
  LOCAL_REPLAY_VERSION,
  LOCAL_ROOM_CODE,
} from './constants';
import { createDirectBotRunner } from './directBotRunner';
import { createReplayId } from './replay';
import { resolveReplayStore } from './replayStore';
import { appendLocalMatchRecord } from './records';
import { LOCAL_SAVE_VERSION, parseLocalSave } from './save';
import { resolveSaveStore } from './saveStore';
import { createRuntimeSeed } from './seed';
import { readSavedNickname, resolveStorage, saveNickname } from './storage';
import type {
  LocalBotRunner,
  LocalMatchRecord,
  LocalPublicSeat,
  LocalPublicSeats,
  LocalReplayRecord,
  LocalRoomOptions,
  LocalRoomSession,
  LocalRoomSnapshot,
  LocalSaveRecord,
  LocalSaveStore,
  LocalStorageLike,
  ReplayDraft,
  ReplayStore,
} from './types';
import { cloneJson } from './util';
import { createWorkerBotRunner } from './workerBotRunner';

const SEATS = [0, 1, 2, 3] as const;

interface BotDecision {
  seat: SeatIndex;
  view: PlayerView;
  legalActions: Action[];
  difficulty: BotDifficulty;
}

interface SessionRuntime {
  storage: LocalStorageLike | null;
  saveStore: LocalSaveStore | null;
  replayStore: ReplayStore | null;
  replayIdFactory: () => string;
  now: () => number;
  seedFactory: () => number;
  botRunner: LocalBotRunner;
  botTimeoutMs: number;
  botDelayMinMs: number;
  botDelayMaxMs: number;
  botDelayRandom: () => number;
}

interface RestoredState {
  decisionCounter: number;
  recordedRounds: number[];
  replayDraft: ReplayDraft | null;
}

function createDefaultBotRunner(): LocalBotRunner {
  if (typeof Worker === 'undefined') {
    return createDirectBotRunner();
  }
  return createWorkerBotRunner();
}

function parseNonNegativeEnvMs(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim().length === 0) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : fallback;
}

function resolveRuntime(options: LocalRoomOptions): SessionRuntime {
  const botTimeoutMs = options.botTimeoutMs ?? DEFAULT_BOT_TIMEOUT_MS;
  if (!Number.isInteger(botTimeoutMs) || botTimeoutMs <= 0) {
    throw new RangeError('botTimeoutMs 必须为正整数毫秒');
  }
  const isTest = import.meta.env.MODE === 'test';
  const fallbackMin = isTest ? 0 : DEFAULT_BOT_DELAY_MIN_MS;
  const fallbackMax = isTest ? 0 : DEFAULT_BOT_DELAY_MAX_MS;
  const envMin = parseNonNegativeEnvMs(import.meta.env.VITE_BOT_DELAY_MIN_MS, fallbackMin);
  const envMax = parseNonNegativeEnvMs(import.meta.env.VITE_BOT_DELAY_MAX_MS, fallbackMax);
  const safeEnvMin = envMin <= envMax ? envMin : fallbackMin;
  const safeEnvMax = envMin <= envMax ? envMax : fallbackMax;
  const botDelayMinMs = options.botDelayMinMs ?? safeEnvMin;
  const botDelayMaxMs = options.botDelayMaxMs ?? safeEnvMax;
  if (!Number.isInteger(botDelayMinMs) || botDelayMinMs < 0) {
    throw new RangeError('botDelayMinMs 必须为非负整数毫秒');
  }
  if (!Number.isInteger(botDelayMaxMs) || botDelayMaxMs < 0) {
    throw new RangeError('botDelayMaxMs 必须为非负整数毫秒');
  }
  if (botDelayMinMs > botDelayMaxMs) {
    throw new RangeError('botDelayMinMs 不能大于 botDelayMaxMs');
  }
  return {
    storage: resolveStorage(options.storage),
    saveStore: resolveSaveStore(options.saveStore),
    replayStore: resolveReplayStore(options.replayStore),
    replayIdFactory: options.replayIdFactory ?? createReplayId,
    now: options.now ?? (() => Date.now()),
    seedFactory: options.seedFactory ?? createRuntimeSeed,
    botRunner: options.botRunner ?? createDefaultBotRunner(),
    botTimeoutMs,
    botDelayMinMs,
    botDelayMaxMs,
    botDelayRandom: options.botDelayRandom ?? Math.random,
  };
}

function nextBotDelayMs(runtime: SessionRuntime): number {
  const span = runtime.botDelayMaxMs - runtime.botDelayMinMs + 1;
  if (span <= 1) return runtime.botDelayMinMs;
  const raw = runtime.botDelayRandom();
  const normalized = Number.isFinite(raw) ? Math.min(Math.max(raw, 0), 0.999999999) : 0;
  return runtime.botDelayMinMs + Math.floor(normalized * span);
}

function createFreshRoom(runtime: SessionRuntime, hostSeat: SeatIndex): RoomState {
  return createRoom({
    code: LOCAL_ROOM_CODE,
    hostPlayerId: LOCAL_HUMAN_ID,
    hostName: readSavedNickname(runtime.storage),
    hostSeat,
  });
}

function findLocalHumanSeat(room: RoomState): SeatIndex {
  const seat = SEATS.find((index) => {
    const occupant = room.seats[index];
    return occupant.kind === 'human' && occupant.playerId === LOCAL_HUMAN_ID;
  });
  if (seat === undefined) {
    throw new Error('本地房间缺少真人座位');
  }
  return seat;
}

function publicSeat(occupant: SeatOccupant): LocalPublicSeat {
  switch (occupant.kind) {
    case 'empty':
      return { kind: 'empty' };
    case 'human':
      return { kind: 'human', name: occupant.name };
    case 'bot':
      return {
        kind: 'bot',
        botId: occupant.botId,
        name: occupant.name,
        difficulty: occupant.difficulty,
      };
  }
}

function publicSeats(room: RoomState): LocalPublicSeats {
  const seats = room.seats.map((occupant) => publicSeat(occupant));
  return [seats[0]!, seats[1]!, seats[2]!, seats[3]!];
}

function buildSnapshot(room: RoomState): LocalRoomSnapshot {
  if (room.status === 'closed' || room.hostSeat === null) {
    throw new Error('本地房间状态异常');
  }
  const humanSeat = findLocalHumanSeat(room);
  const playerView = room.game === null ? null : getPlayerView(room.game, humanSeat);
  return {
    status: room.status,
    hostSeat: room.hostSeat,
    humanSeat,
    seats: publicSeats(room),
    round: room.round,
    nextDealerSeat: room.nextDealerSeat,
    ruleConfig: { ...room.ruleConfig },
    playerView,
    awaitingHuman:
      room.status === 'playing' && playerView !== null && playerView.legalActions.length > 0,
  };
}

function buildRecord(snapshot: LocalRoomSnapshot, nowMs: number): LocalMatchRecord {
  const view = snapshot.playerView;
  if (view === null || view.settlement === null) {
    throw new Error('结算快照缺少结算信息');
  }
  return {
    playedAt: new Date(nowMs).toISOString(),
    round: snapshot.round,
    humanSeat: snapshot.humanSeat,
    seats: cloneJson(snapshot.seats),
    settlement: cloneJson(view.settlement),
    scores: [...view.scores] as [number, number, number, number],
    ruleConfig: { ...snapshot.ruleConfig },
  };
}

function findNextBotDecision(room: RoomState): BotDecision | null {
  if (room.status !== 'playing' || room.game === null) return null;
  for (const seat of SEATS) {
    const occupant = room.seats[seat];
    if (occupant.kind !== 'bot') continue;
    const view = getPlayerView(room.game, seat);
    if (view.legalActions.length === 0) continue;
    return {
      seat,
      view,
      legalActions: view.legalActions,
      difficulty: occupant.difficulty,
    };
  }
  return null;
}

function deriveBotSeed(
  gameSeed: number,
  round: number,
  decisionIndex: number,
  seat: SeatIndex,
): number {
  const seedPart = gameSeed >>> 0;
  const roundPart = Math.imul(round, 0x9e3779b1);
  const decisionPart = Math.imul(decisionIndex, 0x85ebca6b);
  const seatPart = Math.imul(seat + 1, 0xc2b2ae35);
  return (seedPart ^ roundPart ^ decisionPart ^ seatPart) >>> 0;
}

function isActionShape(value: unknown): value is Action {
  if (typeof value !== 'object' || value === null) return false;
  const type = (value as { type?: unknown }).type;
  return type === 'discard' || type === 'selfHu' || type === 'selfGang' || type === 'claim';
}

function extractResponseAction(response: BotResponse | null, requestId: string): Action | null {
  if (response === null || response.requestId !== requestId) return null;
  if ('error' in response) return null;
  if (!('action' in response) || !isActionShape(response.action)) return null;
  return response.action;
}

function createSession(
  initialRoom: RoomState,
  runtime: SessionRuntime,
  restored?: RestoredState,
): LocalRoomSession {
  let room = initialRoom;
  let snapshot = buildSnapshot(room);
  const listeners = new Set<(value: LocalRoomSnapshot) => void>();
  const recordedRounds = new Set<number>(restored?.recordedRounds ?? []);
  if (restored !== undefined && room.status === 'settled') {
    recordedRounds.add(room.round);
  }
  let decisionCounter = restored?.decisionCounter ?? 0;
  let activeReplay: ReplayDraft | null = restored?.replayDraft
    ? cloneJson(restored.replayDraft)
    : null;
  let draining = false;
  let drainRequested = false;
  let disposed = false;
  let pendingSave: LocalSaveRecord | null = null;
  let saveInFlight: Promise<void> | null = null;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  let botDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let botDelayResolve: (() => void) | null = null;

  function waitBotDelay(ms: number): Promise<void> {
    if (ms <= 0 || disposed) return Promise.resolve();
    return new Promise((resolve) => {
      botDelayResolve = resolve;
      botDelayTimer = setTimeout(() => {
        botDelayTimer = null;
        botDelayResolve = null;
        resolve();
      }, ms);
    });
  }

  function notify(): void {
    for (const listener of [...listeners]) {
      listener(snapshot);
    }
  }

  async function flushSaves(store: LocalSaveStore): Promise<void> {
    while (pendingSave !== null) {
      const record = pendingSave;
      pendingSave = null;
      try {
        await store.save(record);
      } catch {
        // 存档失败降级为仅当前页面内存，不阻塞游戏
      }
    }
    saveInFlight = null;
  }

  function requestSave(): void {
    const store = runtime.saveStore;
    if (store === null) return;
    const record: LocalSaveRecord = {
      saveVersion: LOCAL_SAVE_VERSION,
      savedAt: new Date(runtime.now()).toISOString(),
      room: cloneJson(room),
      decisionCounter,
      recordedRounds: [...recordedRounds].sort((a, b) => a - b),
    };
    if (activeReplay !== null) {
      record.replayDraft = cloneJson(activeReplay);
    }
    pendingSave = record;
    if (saveInFlight === null) {
      saveInFlight = flushSaves(store);
    }
  }

  function appendReplayAction(seat: SeatIndex, action: Action, round: number): void {
    if (activeReplay === null || activeReplay.round !== round) return;
    activeReplay.actions.push({ seat, action: cloneJson(action) });
  }

  function finalizeReplayIfSettled(): void {
    if (snapshot.status !== 'settled' || activeReplay === null) return;
    if (activeReplay.round !== room.round) return;
    const game = room.game;
    if (game === null || game.phase !== 'ended' || game.settlement === null) return;
    const finished: LocalReplayRecord = {
      replayVersion: LOCAL_REPLAY_VERSION,
      playedAt: new Date(runtime.now()).toISOString(),
      id: activeReplay.id,
      round: activeReplay.round,
      humanSeat: activeReplay.humanSeat,
      ruleConfig: cloneJson(activeReplay.ruleConfig),
      seed: activeReplay.seed,
      dealerSeat: activeReplay.dealerSeat,
      seats: cloneJson(activeReplay.seats),
      actions: cloneJson(activeReplay.actions),
    };
    activeReplay = null;
    const replayStore = runtime.replayStore;
    if (replayStore !== null) {
      void replayStore.save(finished).catch(() => {
        // 回放保存失败静默降级，不影响本地摘要与牌局
      });
    }
  }

  function refreshSnapshot(): void {
    snapshot = buildSnapshot(room);
    if (snapshot.status === 'settled' && !recordedRounds.has(room.round)) {
      recordedRounds.add(room.round);
      appendLocalMatchRecord(buildRecord(snapshot, runtime.now()), runtime.storage);
    }
    finalizeReplayIfSettled();
    requestSave();
    notify();
  }

  function ensureNotDisposed(): void {
    if (disposed) {
      throw new RoomRuleError('INVALID_STATE', '本地房间已关闭');
    }
  }

  function tryApplyBotAction(seat: SeatIndex, action: Action, expectedRoom: RoomState): boolean {
    if (disposed || room !== expectedRoom) return false;
    try {
      const nextRoom = roomSubmitGameAction(room, { kind: 'bot', seat }, action).state;
      appendReplayAction(seat, action, nextRoom.round);
      room = nextRoom;
      refreshSnapshot();
      return true;
    } catch {
      // 人机响应/兜底动作必须经房间重新校验，校验失败交由调用方回退
      return false;
    }
  }

  async function drainBots(): Promise<void> {
    while (!disposed && room.status === 'playing') {
      const decision = findNextBotDecision(room);
      if (decision === null) break;
      const roomBeforeDelay = room;
      const delay = nextBotDelayMs(runtime);
      if (delay > 0) {
        await waitBotDelay(delay);
      }
      if (disposed) break;
      if (room !== roomBeforeDelay) continue;
      const capturedRoom = room;
      const game = capturedRoom.game;
      if (game === null) break;
      const decisionIndex = decisionCounter;
      decisionCounter += 1;
      const request: BotRequest = {
        requestId: `local-${capturedRoom.round}-${decisionIndex}-${decision.seat}`,
        view: decision.view,
        legalActions: decision.legalActions,
        difficulty: decision.difficulty,
        seed: deriveBotSeed(game.seed, capturedRoom.round, decisionIndex, decision.seat),
        deadlineMs: BOT_DEADLINE_MS,
        minFan: capturedRoom.ruleConfig.minFan,
      };

      let response: BotResponse | null = null;
      try {
        response = await runtime.botRunner.request(request, runtime.botTimeoutMs);
      } catch {
        response = null;
      }
      if (disposed) break;
      if (room !== capturedRoom) continue;

      const action = extractResponseAction(response, request.requestId);
      let applied = false;
      if (action !== null) {
        applied = tryApplyBotAction(decision.seat, action, capturedRoom);
        if (disposed) break;
        if (applied) continue;
        if (room !== capturedRoom) continue;
      }

      const fallback = fallbackAction(decision.legalActions);
      applied = tryApplyBotAction(decision.seat, fallback, capturedRoom);
      if (!applied && !disposed && room === capturedRoom) {
        break;
      }
    }
  }

  function kickBots(): void {
    if (disposed || room.status !== 'playing') return;
    if (draining) {
      drainRequested = true;
      return;
    }
    draining = true;
    void drainBots().finally(() => {
      draining = false;
      if (drainRequested) {
        drainRequested = false;
        kickBots();
      }
    });
  }

  function applyRoomResult(nextRoom: RoomState, kick: boolean): void {
    room = nextRoom;
    refreshSnapshot();
    if (kick) kickBots();
  }

  const session: LocalRoomSession = {
    getSnapshot(): LocalRoomSnapshot {
      return snapshot;
    },

    subscribe(listener): () => void {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    selectSeat(seat): void {
      ensureNotDisposed();
      applyRoomResult(roomSelectSeat(room, LOCAL_HUMAN_ID, seat).state, false);
    },

    fillBot(seat, difficulty): void {
      ensureNotDisposed();
      applyRoomResult(roomFillBot(room, LOCAL_HUMAN_ID, seat, difficulty).state, false);
    },

    clearBot(seat): void {
      ensureNotDisposed();
      applyRoomResult(roomClearBot(room, LOCAL_HUMAN_ID, seat).state, false);
    },

    setBotDifficulty(seat, difficulty): void {
      ensureNotDisposed();
      applyRoomResult(roomSetBotDifficulty(room, LOCAL_HUMAN_ID, seat, difficulty).state, false);
    },

    setRuleConfig(ruleConfig): void {
      ensureNotDisposed();
      applyRoomResult(roomSetRuleConfig(room, LOCAL_HUMAN_ID, ruleConfig).state, false);
    },

    setNickname(name): void {
      ensureNotDisposed();
      const nextRoom = roomRenameHuman(room, LOCAL_HUMAN_ID, name).state;
      room = nextRoom;
      const seat = findLocalHumanSeat(room);
      const occupant = room.seats[seat];
      if (occupant.kind === 'human') {
        saveNickname(occupant.name, runtime.storage);
      }
      refreshSnapshot();
    },

    startGame(): void {
      ensureNotDisposed();
      const seed = runtime.seedFactory();
      const result = roomStartGame(room, LOCAL_HUMAN_ID, seed);
      const started = result.state;
      const humanSeat = findLocalHumanSeat(started);
      activeReplay = {
        id: runtime.replayIdFactory(),
        startedAt: new Date(runtime.now()).toISOString(),
        round: started.round,
        humanSeat,
        ruleConfig: cloneJson(started.ruleConfig),
        seed,
        dealerSeat: started.game?.dealerSeat ?? started.nextDealerSeat,
        seats: publicSeats(started),
        actions: [],
      };
      applyRoomResult(started, true);
    },

    submitHumanAction(action): void {
      ensureNotDisposed();
      const result = roomSubmitGameAction(
        room,
        { kind: 'human', playerId: LOCAL_HUMAN_ID },
        action,
      );
      const humanSeat = findLocalHumanSeat(result.state);
      appendReplayAction(humanSeat, action, result.state.round);
      applyRoomResult(result.state, true);
    },

    returnToLobby(): void {
      ensureNotDisposed();
      activeReplay = null;
      applyRoomResult(roomReturnToLobby(room, LOCAL_HUMAN_ID).state, false);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
      if (botDelayTimer !== null) {
        clearTimeout(botDelayTimer);
        botDelayTimer = null;
      }
      if (botDelayResolve !== null) {
        const resolve = botDelayResolve;
        botDelayResolve = null;
        resolve();
      }
      listeners.clear();
      runtime.botRunner.dispose();
      if (pendingSave !== null && saveInFlight === null && runtime.saveStore !== null) {
        saveInFlight = flushSaves(runtime.saveStore);
      }
    },
  };

  if (restored !== undefined && room.status === 'playing') {
    resumeTimer = setTimeout(() => {
      resumeTimer = null;
      kickBots();
    }, 0);
  }

  return session;
}

export function createLocalRoom(options: LocalRoomOptions = {}): LocalRoomSession {
  const runtime = resolveRuntime(options);
  const initialRoom = createFreshRoom(runtime, options.hostSeat ?? 0);
  return createSession(initialRoom, runtime);
}

/** 读取版本化本地存档并恢复；无有效存档时以全新大厅启动。 */
export async function loadLocalRoom(options: LocalRoomOptions = {}): Promise<LocalRoomSession> {
  const runtime = resolveRuntime(options);
  const store = runtime.saveStore;
  let record: LocalSaveRecord | null = null;
  if (store !== null) {
    let raw: unknown = null;
    try {
      raw = await store.load();
    } catch {
      raw = null;
    }
    if (raw !== null && raw !== undefined) {
      record = parseLocalSave(raw);
      if (record === null) {
        try {
          await store.clear();
        } catch {
          // 清理损坏存档失败不阻塞新大厅
        }
      }
    }
  }
  if (record !== null) {
    const humanSeat = findLocalHumanSeat(record.room);
    const draft = record.replayDraft;
    const replayDraft =
      record.room.status === 'playing' &&
      draft !== undefined &&
      draft.round === record.room.round &&
      draft.humanSeat === humanSeat
        ? draft
        : null;
    return createSession(record.room, runtime, {
      decisionCounter: record.decisionCounter,
      recordedRounds: record.recordedRounds,
      replayDraft,
    });
  }
  const initialRoom = createFreshRoom(runtime, options.hostSeat ?? 0);
  return createSession(initialRoom, runtime);
}
