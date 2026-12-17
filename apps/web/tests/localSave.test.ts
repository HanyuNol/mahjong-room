import { describe, expect, it } from 'vitest';
import type { BotRequest, BotResponse } from '@mahjong/ai';
import type { Action, PlayerView } from '@mahjong/core';
import {
  createLocalRoom,
  listLocalMatchRecords,
  loadLocalRoom,
  type LocalBotRunner,
  type LocalRoomOptions,
  type LocalRoomSession,
  type LocalSaveRecord,
  type LocalSaveStore,
} from '../src/local';
import { createDirectBotRunner } from '../src/local/directBotRunner';
import {
  createMemoryStorage,
  fillAllBots,
  firstLegalHumanAction,
  playHandToSettled,
  waitFor,
} from './testUtils';

const FIXED_NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class MemorySaveStore implements LocalSaveStore {
  record: unknown;
  saves: LocalSaveRecord[] = [];
  loadCalls = 0;
  clearCalls = 0;
  loadError: Error | null = null;
  saveError: Error | null = null;
  clearError: Error | null = null;

  constructor(initial: unknown = null) {
    this.record = initial;
  }

  async load(): Promise<unknown> {
    this.loadCalls += 1;
    if (this.loadError !== null) throw this.loadError;
    return this.record === null ? null : clone(this.record);
  }

  async save(record: LocalSaveRecord): Promise<void> {
    if (this.saveError !== null) throw this.saveError;
    const copy = clone(record);
    this.saves.push(copy);
    this.record = copy;
  }

  async clear(): Promise<void> {
    this.clearCalls += 1;
    if (this.clearError !== null) throw this.clearError;
    this.record = null;
  }
}

function lastRecord(store: MemorySaveStore): LocalSaveRecord | null {
  return store.record === null ? null : (store.record as LocalSaveRecord);
}

async function waitForSaved(
  store: MemorySaveStore,
  predicate: (record: LocalSaveRecord) => boolean,
  message = '等待本地存档超时',
): Promise<LocalSaveRecord> {
  await waitFor(
    () => {
      const record = lastRecord(store);
      return record !== null && predicate(record);
    },
    3000,
    message,
  );
  return lastRecord(store)!;
}

function options(
  store: LocalSaveStore | null,
  overrides: Partial<LocalRoomOptions> = {},
): LocalRoomOptions {
  return {
    storage: null,
    saveStore: store,
    now: () => FIXED_NOW,
    seedFactory: () => 20261217,
    botRunner: createDirectBotRunner(),
    ...overrides,
  };
}

function chooseDiscardOrPass(view: PlayerView): Action {
  const discard = view.legalActions.find((action) => action.type === 'discard');
  if (discard !== undefined) return discard;
  const pass = view.legalActions.find(
    (action) => action.type === 'claim' && action.claim.kind === 'pass',
  );
  if (pass !== undefined) return pass;
  return firstLegalHumanAction(view);
}

function snapshotMatchesSaved(
  saved: LocalSaveRecord,
  snapshot: {
    status: string;
    round: number;
    playerView: PlayerView | null;
  },
): boolean {
  const game = saved.room.game;
  const view = snapshot.playerView;
  if (game === null || view === null) return false;
  const seat = saved.room.seats.findIndex(
    (item) => item.kind === 'human' && item.playerId === 'local-human',
  );
  if (seat < 0) return false;
  return (
    saved.room.status === snapshot.status &&
    saved.room.round === snapshot.round &&
    game.currentSeat === view.currentSeat &&
    game.phase === view.phase &&
    game.wall.length === view.wallRemaining &&
    game.discards.length === view.discards.length &&
    game.hands[seat] !== undefined &&
    game.hands[seat]!.length === view.hand.length &&
    game.drawnTiles[seat] === view.drawnTile
  );
}

async function waitForHumanTurn(session: LocalRoomSession): Promise<void> {
  await waitFor(() => {
    const snapshot = session.getSnapshot();
    return snapshot.status !== 'playing' || snapshot.awaitingHuman;
  }, 15000);
  let previous = session.getSnapshot();
  let stable = 0;
  for (let tick = 0; tick < 100 && stable < 5; tick += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    const current = session.getSnapshot();
    if (current === previous) {
      stable += 1;
    } else {
      previous = current;
      stable = 0;
    }
  }
}

function playSomeTurns(session: LocalRoomSession, targetHumanActions: number): Promise<void> {
  return (async () => {
    let humanActions = 0;
    const deadline = Date.now() + 15000;
    while (humanActions < targetHumanActions && Date.now() < deadline) {
      const snapshot = session.getSnapshot();
      if (snapshot.status !== 'playing') break;
      if (snapshot.awaitingHuman && snapshot.playerView !== null) {
        session.submitHumanAction(chooseDiscardOrPass(snapshot.playerView));
        humanActions += 1;
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    expect(humanActions).toBe(targetHumanActions);
    await waitForHumanTurn(session);
  })();
}

describe('FR-09 本地存档与续局：保存与恢复', () => {
  it('大厅操作自动保存，loadLocalRoom 恢复选座/昵称/人机/难度且快照不暴露存档字段', async () => {
    const store = new MemorySaveStore();
    const storage = createMemoryStorage();
    const session = await loadLocalRoom(options(store, { storage }));
    expect(session.getSnapshot().status).toBe('lobby');
    expect(Object.keys(session.getSnapshot()).sort()).toEqual([
      'awaitingHuman',
      'hostSeat',
      'humanSeat',
      'nextDealerSeat',
      'playerView',
      'round',
      'ruleConfig',
      'seats',
      'status',
    ]);

    session.setNickname('存档玩家');
    session.selectSeat(2);
    session.fillBot(0, 'normal');
    session.fillBot(1, 'easy');
    session.setBotDifficulty(1, 'normal');
    const expected = clone(session.getSnapshot());
    const saved = await waitForSaved(
      store,
      (record) => record.room.status === 'lobby' && record.room.round === 0,
    );
    expect(saved.saveVersion).toBe(1);
    expect(saved.savedAt).toBe(new Date(FIXED_NOW).toISOString());
    expect(saved.room.code).toBe('MJHALL');
    expect(saved.decisionCounter).toBe(0);
    expect(saved.recordedRounds).toEqual([]);
    expect(saved.room.seats[2]).toMatchObject({ kind: 'human', name: '存档玩家' });
    expect(saved.room.seats[1]).toMatchObject({ kind: 'bot', difficulty: 'normal' });
    expect(JSON.stringify(session.getSnapshot())).not.toContain('saveVersion');
    expect(JSON.stringify(session.getSnapshot())).not.toContain('recordedRounds');
    expect(JSON.stringify(session.getSnapshot())).not.toContain('MJHALL');
    session.dispose();

    const restoredStorage = createMemoryStorage();
    const restored = await loadLocalRoom(options(store, { storage: restoredStorage }));
    expect(restored.getSnapshot()).toEqual(expected);
    expect(restored.getSnapshot().hostSeat).toBe(2);
    expect(restored.getSnapshot().seats[2]).toEqual({ kind: 'human', name: '存档玩家' });
    expect(restored.getSnapshot().seats[1]).toMatchObject({ kind: 'bot', difficulty: 'normal' });
    restored.dispose();
  });

  it('createLocalRoom 同步新建也会保存后续变更，可被 loadLocalRoom 恢复', async () => {
    const store = new MemorySaveStore();
    const session = createLocalRoom(options(store));
    session.fillBot(1, 'easy');
    session.fillBot(2, 'easy');
    session.fillBot(3, 'easy');
    await waitForSaved(store, (record) => record.room.status === 'lobby');
    session.dispose();

    const restored = await loadLocalRoom(options(store));
    expect(restored.getSnapshot().status).toBe('lobby');
    expect(restored.getSnapshot().seats[1]).toMatchObject({ kind: 'bot', difficulty: 'easy' });
    expect(restored.getSnapshot().seats[2]).toMatchObject({ kind: 'bot', difficulty: 'easy' });
    expect(restored.getSnapshot().seats[3]).toMatchObject({ kind: 'bot', difficulty: 'easy' });
    restored.dispose();
  });

  it('进行中自动保存并在刷新恢复同一手牌/牌墙/阶段，继续完成结算且恢复结算不重复记记录', async () => {
    const store = new MemorySaveStore();
    const storage = createMemoryStorage();
    const session = await loadLocalRoom(options(store, { storage, seedFactory: () => 42 }));
    fillAllBots(session, 'easy');
    session.startGame();
    await playSomeTurns(session, 2);
    const beforeReload = clone(session.getSnapshot());
    expect(beforeReload.status).toBe('playing');
    expect(beforeReload.playerView?.hand.length).toBeGreaterThan(0);

    await waitForSaved(store, (record) => snapshotMatchesSaved(record, beforeReload));
    const savedBefore = lastRecord(store)!;
    expect(savedBefore.room.status).toBe('playing');
    expect(savedBefore.room.game).not.toBeNull();
    expect(savedBefore.decisionCounter).toBeGreaterThanOrEqual(0);
    session.dispose();

    const restored = await loadLocalRoom(
      options(store, {
        storage,
        seedFactory: () => 999999,
        now: () => FIXED_NOW + 60_000,
      }),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(restored.getSnapshot()).toEqual(beforeReload);

    await playHandToSettled(restored, chooseDiscardOrPass, 20_000);
    const settledSnapshot = clone(restored.getSnapshot());
    expect(settledSnapshot.status).toBe('settled');
    expect(settledSnapshot.playerView?.settlement).not.toBeNull();
    await waitForSaved(
      store,
      (record) =>
        record.room.status === 'settled' && record.recordedRounds.includes(record.room.round),
    );
    const recordsAfterFirstSettle = listLocalMatchRecords(storage);
    expect(recordsAfterFirstSettle).toHaveLength(1);
    restored.dispose();

    // 结算状态刷新：仍停在结算，且本地对局记录不会因为恢复而重复追加
    const resumedSettled = await loadLocalRoom(options(store, { storage, seedFactory: () => 1 }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(resumedSettled.getSnapshot()).toEqual(settledSnapshot);
    expect(listLocalMatchRecords(storage)).toHaveLength(1);
    const settledSave = lastRecord(store)!;
    expect(settledSave.room.status).toBe('settled');
    expect(settledSave.recordedRounds).toEqual([1]);

    // 恢复结算后可回大厅并开下一局，轮庄字段保留
    resumedSettled.returnToLobby();
    await waitForSaved(store, (record) => record.room.status === 'lobby');
    const lobby = resumedSettled.getSnapshot();
    expect(lobby.status).toBe('lobby');
    expect(lobby.round).toBe(1);
    expect(lobby.nextDealerSeat).toBe(settledSnapshot.nextDealerSeat);
    resumedSettled.dispose();
  });

  it('恢复后进行中的人机调度继续推进，且决策计数恢复后行为确定', async () => {
    const store = new MemorySaveStore();
    const seed = 7;
    const base = await loadLocalRoom(options(store, { seedFactory: () => seed }));
    fillAllBots(base, 'easy');
    base.startGame();
    await playSomeTurns(base, 1);
    const before = clone(base.getSnapshot());
    await waitForSaved(store, (record) => snapshotMatchesSaved(record, before));
    const rawSave = clone(lastRecord(store)!);
    base.dispose();

    function loggingRunner(log: BotRequest[]): LocalBotRunner {
      const direct = createDirectBotRunner();
      return {
        request(request: BotRequest, timeoutMs: number): Promise<BotResponse> {
          log.push(clone(request));
          return direct.request(request, timeoutMs);
        },
        dispose(): void {
          direct.dispose();
        },
      };
    }

    const storeA = new MemorySaveStore(rawSave);
    const storeB = new MemorySaveStore(rawSave);
    const logA: BotRequest[] = [];
    const logB: BotRequest[] = [];
    const sessionA = await loadLocalRoom(
      options(storeA, { seedFactory: () => 123, botRunner: loggingRunner(logA) }),
    );
    const sessionB = await loadLocalRoom(
      options(storeB, { seedFactory: () => 456, botRunner: loggingRunner(logB) }),
    );
    expect(sessionA.getSnapshot()).toEqual(sessionB.getSnapshot());
    expect(sessionA.getSnapshot()).toEqual(before);

    const view = sessionA.getSnapshot().playerView!;
    const action = chooseDiscardOrPass(view);
    sessionA.submitHumanAction(action);
    sessionB.submitHumanAction(action);
    await waitFor(() => logA.length > 0 && logB.length > 0, 5000);
    expect(logA[0]?.requestId).toBe(logB[0]?.requestId);
    expect(logA[0]?.seed).toBe(logB[0]?.seed);
    expect(logA[0]?.view).toEqual(logB[0]?.view);
    expect(logA[0]?.legalActions).toEqual(logB[0]?.legalActions);
    sessionA.dispose();
    sessionB.dispose();
  });

  it('恢复在等待人机行动时的存档会自动继续人机调度直到真人回合或结算', async () => {
    const store = new MemorySaveStore();
    const blocking: LocalBotRunner = {
      request: () => new Promise<BotResponse>(() => {}),
      dispose: () => {},
    };
    const session = await loadLocalRoom(
      options(store, { seedFactory: () => 42, botRunner: blocking }),
    );
    fillAllBots(session, 'easy');
    session.startGame();
    const view = session.getSnapshot().playerView!;
    session.submitHumanAction(chooseDiscardOrPass(view));
    const saved = await waitForSaved(
      store,
      (record) =>
        record.room.status === 'playing' &&
        record.room.game !== null &&
        record.room.game.discards.length === 1,
    );
    const rawSave = clone(saved);
    session.dispose();

    const restored = await loadLocalRoom(
      options(new MemorySaveStore(rawSave), { seedFactory: () => 42 }),
    );
    const initial = restored.getSnapshot();
    await waitFor(() => restored.getSnapshot() !== initial, 5000, '恢复后人机应继续行动');
    await waitFor(() => {
      const snapshot = restored.getSnapshot();
      return snapshot.status === 'settled' || snapshot.awaitingHuman;
    }, 15000);
    restored.dispose();
  });
});

describe('FR-09 本地存档：损坏、失败与生命周期降级', () => {
  async function createValidPlayingRecord(): Promise<LocalSaveRecord> {
    const store = new MemorySaveStore();
    const session = await loadLocalRoom(options(store, { seedFactory: () => 42 }));
    fillAllBots(session, 'easy');
    session.startGame();
    await waitForSaved(store, (record) => record.room.status === 'playing');
    const record = clone(lastRecord(store)!);
    session.dispose();
    return record;
  }

  it('损坏/版本不支持/不变量失败/非本地存档均降级新大厅并尝试清理槽', async () => {
    const valid = await createValidPlayingRecord();
    const mutatedGame = clone(valid);
    if (mutatedGame.room.game !== null) mutatedGame.room.game.hands[0] = [];
    const wrongCode = clone(valid);
    wrongCode.room.code = 'ABC234';
    const wrongVersion = { ...clone(valid), saveVersion: 2 };
    const wrongStatus = clone(valid);
    wrongStatus.room.status = 'closed';
    const badDecision = { ...clone(valid), decisionCounter: -1 };
    const badRounds = { ...clone(valid), recordedRounds: [0] };

    const cases: Array<{ name: string; raw: unknown }> = [
      { name: '非 JSON 字符串', raw: 'not-a-save' },
      { name: '缺少字段', raw: { saveVersion: 1 } },
      { name: '版本不支持', raw: wrongVersion },
      { name: '游戏不变量失败', raw: mutatedGame },
      { name: '非本地房间码', raw: wrongCode },
      { name: 'closed 状态', raw: wrongStatus },
      { name: '决策计数非法', raw: badDecision },
      { name: '记录局号非法', raw: badRounds },
    ];

    for (const item of cases) {
      const store = new MemorySaveStore(item.raw);
      const session = await loadLocalRoom(options(store));
      expect(session.getSnapshot().status, item.name).toBe('lobby');
      expect(session.getSnapshot().round, item.name).toBe(0);
      expect(store.clearCalls, item.name).toBeGreaterThanOrEqual(1);
      expect(lastRecord(store), item.name).toBeNull();
      session.fillBot(1, 'easy');
      expect(session.getSnapshot().seats[1], item.name).toMatchObject({
        kind: 'bot',
        difficulty: 'easy',
      });
      session.dispose();
    }
  });

  it('恢复 settled 存档时即使 recordedRounds 缺少当前局也不重复追加记录', async () => {
    const store = new MemorySaveStore();
    const storage = createMemoryStorage();
    const base = await loadLocalRoom(options(store, { storage, seedFactory: () => 42 }));
    fillAllBots(base, 'easy');
    base.startGame();
    await playHandToSettled(base, chooseDiscardOrPass, 20_000);
    const saved = await waitForSaved(
      store,
      (record) => record.room.status === 'settled' && record.recordedRounds.includes(1),
    );
    const raw = clone(saved);
    raw.recordedRounds = [];
    base.dispose();

    const freshStorage = createMemoryStorage();
    const restored = await loadLocalRoom(
      options(new MemorySaveStore(raw), { storage: freshStorage, seedFactory: () => 1 }),
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(restored.getSnapshot().status).toBe('settled');
    expect(listLocalMatchRecords(freshStorage)).toHaveLength(0);
    restored.dispose();
  });

  it('load/save/clear 抛异常时不影响开局与操作，后续可恢复写入', async () => {
    const loadFailStore = new MemorySaveStore();
    loadFailStore.loadError = new Error('IndexedDB 被禁用');
    const fromFailedLoad = await loadLocalRoom(options(loadFailStore));
    expect(fromFailedLoad.getSnapshot().status).toBe('lobby');
    fromFailedLoad.fillBot(1, 'easy');
    expect(fromFailedLoad.getSnapshot().seats[1]?.kind).toBe('bot');
    fromFailedLoad.dispose();

    const corruptStore = new MemorySaveStore('corrupt');
    corruptStore.clearError = new Error('清理失败');
    const fromCorrupt = await loadLocalRoom(options(corruptStore));
    expect(fromCorrupt.getSnapshot().status).toBe('lobby');
    fromCorrupt.dispose();

    const saveFailStore = new MemorySaveStore();
    saveFailStore.saveError = new Error('配额不足');
    const session = await loadLocalRoom(options(saveFailStore));
    session.fillBot(1, 'easy');
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(session.getSnapshot().seats[1]?.kind).toBe('bot');
    saveFailStore.saveError = null;
    session.fillBot(2, 'normal');
    const saved = await waitForSaved(
      saveFailStore,
      (record) => record.room.seats[2]?.kind === 'bot',
    );
    expect(saved.room.seats[1]?.kind).toBe('bot');
    expect(saved.room.seats[2]).toMatchObject({ kind: 'bot', difficulty: 'normal' });
    session.dispose();

    const disabled = await loadLocalRoom(options(null));
    disabled.fillBot(1, 'easy');
    expect(disabled.getSnapshot().seats[1]?.kind).toBe('bot');
    disabled.dispose();
  });

  it('保存串行合并只落盘最新状态，dispose 时仍落地最后一次待写记录且不再通知', async () => {
    const calls: LocalSaveRecord[] = [];
    let releaseFirst: (() => void) | null = null;
    const store: LocalSaveStore = {
      load: async () => null,
      save(record: LocalSaveRecord): Promise<void> {
        calls.push(clone(record));
        if (calls.length === 1) {
          return new Promise<void>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return Promise.resolve();
      },
      clear: async () => {},
    };

    const session = await loadLocalRoom(options(store));
    let notifications = 0;
    session.subscribe(() => {
      notifications += 1;
    });
    session.fillBot(1, 'easy');
    session.fillBot(2, 'easy');
    session.fillBot(3, 'normal');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.room.seats[1]?.kind).toBe('bot');
    const beforeDispose = notifications;
    session.dispose();
    expect(notifications).toBe(beforeDispose);
    releaseFirst!();
    await waitFor(() => calls.length === 2, 2000, 'dispose 后待写记录应落地');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.room.seats[1]?.kind).toBe('bot');
    expect(calls[1]?.room.seats[2]?.kind).toBe('bot');
    expect(calls[1]?.room.seats[3]).toMatchObject({ kind: 'bot', difficulty: 'normal' });
  });
});

describe('FR-09 / FR-10 存档与困难难度', () => {
  it('含 hard 人机的本地大厅可自动保存并被 loadLocalRoom 恢复', async () => {
    const store = new MemorySaveStore();
    const session = await loadLocalRoom(options(store));
    session.fillBot(1, 'hard');
    session.fillBot(2, 'normal');
    session.fillBot(3, 'hard');
    const saved = await waitForSaved(
      store,
      (record) =>
        record.room.status === 'lobby' &&
        record.room.seats[1]?.kind === 'bot' &&
        record.room.seats[1]?.difficulty === 'hard',
    );
    expect(saved.room.seats[3]).toMatchObject({ kind: 'bot', difficulty: 'hard' });
    session.dispose();

    const restored = await loadLocalRoom(options(store));
    expect(restored.getSnapshot().seats[1]).toMatchObject({ kind: 'bot', difficulty: 'hard' });
    expect(restored.getSnapshot().seats[2]).toMatchObject({ kind: 'bot', difficulty: 'normal' });
    expect(restored.getSnapshot().seats[3]).toMatchObject({ kind: 'bot', difficulty: 'hard' });
    restored.dispose();
  });
});
