import { describe, expect, it } from 'vitest';
import { assertValidGameState, getPlayerView } from '@mahjong/core';
import {
  buildReplayStates,
  clearLocalReplays,
  createLocalRoom,
  listLocalReplays,
  loadLocalRoom,
  parseReplayRecord,
  replayFileName,
  replayStateAt,
  serializeReplayExport,
  verifyReplayRecord,
  type LocalReplayRecord,
  type LocalRoomSession,
  type ReplayStore,
} from '../src/local';
import { createDirectBotRunner } from '../src/local/directBotRunner';
import { fillAllBots, firstLegalHumanAction, playHandToSettled, waitFor } from './testUtils';

const FIXED_NOW = Date.UTC(2026, 11, 17, 12, 0, 0);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class MemoryReplayStore implements ReplayStore {
  records: unknown[] = [];
  listError: Error | null = null;
  saveError: Error | null = null;
  clearError: Error | null = null;
  clearCalls = 0;

  async list(): Promise<unknown[]> {
    if (this.listError !== null) throw this.listError;
    return clone(this.records);
  }

  async load(id: string): Promise<unknown> {
    const found = this.records.find(
      (item) => typeof item === 'object' && item !== null && (item as { id?: unknown }).id === id,
    );
    return found === undefined ? null : clone(found);
  }

  async save(record: LocalReplayRecord): Promise<void> {
    if (this.saveError !== null) throw this.saveError;
    this.records.push(clone(record));
  }

  async clear(): Promise<void> {
    this.clearCalls += 1;
    if (this.clearError !== null) throw this.clearError;
    this.records = [];
  }
}

class MemorySaveStore {
  record: unknown;
  saves: unknown[] = [];

  constructor(initial: unknown = null) {
    this.record = initial;
  }

  async load(): Promise<unknown> {
    return this.record === null ? null : clone(this.record);
  }

  async save(record: unknown): Promise<void> {
    this.record = clone(record);
    this.saves.push(clone(record));
  }

  async clear(): Promise<void> {
    this.record = null;
  }
}

function waitForReplaySave(store: MemoryReplayStore): Promise<LocalReplayRecord> {
  return (async () => {
    await waitFor(() => store.records.length > 0, 3000, '等待回放记录保存超时');
    return parseReplayRecord(store.records[0])!;
  })();
}

async function playSomeHumanActions(session: LocalRoomSession, count: number): Promise<void> {
  let done = 0;
  const deadline = Date.now() + 15000;
  while (done < count && Date.now() < deadline) {
    const snapshot = session.getSnapshot();
    if (snapshot.status !== 'playing') break;
    if (snapshot.awaitingHuman && snapshot.playerView !== null) {
      session.submitHumanAction(firstLegalHumanAction(snapshot.playerView));
      done += 1;
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  expect(done).toBe(count);
  await waitFor(() => {
    const snapshot = session.getSnapshot();
    return snapshot.status !== 'playing' || snapshot.awaitingHuman;
  }, 15000);
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
}

describe('FR-11 对局回放：采集、重建与存储', () => {
  it('本地整局采集全部动作并逐 step 重建与原对局快照/结算完全一致', async () => {
    const replayStore = new MemoryReplayStore();
    const saveStore = new MemorySaveStore();
    const session = await loadLocalRoom({
      storage: null,
      saveStore,
      replayStore,
      replayIdFactory: () => 'replay-main',
      now: () => FIXED_NOW,
      seedFactory: () => 11,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');

    const snapshots: ReturnType<LocalRoomSession['getSnapshot']>[] = [];
    session.subscribe((snapshot) => snapshots.push(snapshot));
    session.startGame();
    await playHandToSettled(session, undefined, 20_000);
    expect(session.getSnapshot().status).toBe('settled');

    const replay = await waitForReplaySave(replayStore);
    expect(replay.replayVersion).toBe(1);
    expect(replay.id).toBe('replay-main');
    expect(replay.round).toBe(1);
    expect(replay.seed).toBe(11);
    expect(replay.dealerSeat).toBe(0);
    expect(replay.humanSeat).toBe(0);
    expect(replay.actions.length).toBeGreaterThan(0);
    expect(snapshots.length).toBe(replay.actions.length + 1);

    const states = buildReplayStates(replay);
    expect(states).toHaveLength(replay.actions.length + 1);
    states.forEach((state, index) => {
      assertValidGameState(state);
      expect(getPlayerView(state, replay.humanSeat)).toEqual(snapshots[index]!.playerView);
    });
    const finalState = replayStateAt(replay, replay.actions.length);
    expect(finalState.phase).toBe('ended');
    expect(finalState.settlement).toEqual(session.getSnapshot().playerView?.settlement);
    expect(finalState.scores).toEqual(session.getSnapshot().playerView?.scores);
    expect(verifyReplayRecord(replay)).toBe(true);
    expect(parseReplayRecord(replay)).toEqual(replay);

    // 存档已清除草稿；恢复 settled 不重复写入回放
    await waitFor(() => {
      const saved = saveStore.record as { room?: { status?: string }; replayDraft?: unknown };
      return saved.room?.status === 'settled' && saved.replayDraft === undefined;
    }, 2000);
    session.dispose();
    const resumed = await loadLocalRoom({
      storage: null,
      saveStore,
      replayStore,
      seedFactory: () => 999,
      botRunner: createDirectBotRunner(),
    });
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(resumed.getSnapshot().status).toBe('settled');
    expect(replayStore.records).toHaveLength(1);
    expect(resumed.getSnapshot().playerView?.settlement).toEqual(finalState.settlement);
    resumed.dispose();

    expect(JSON.stringify(session.getSnapshot())).not.toContain('replayVersion');
    expect(JSON.stringify(session.getSnapshot())).not.toContain('actions');
  });

  it('回放导出格式稳定、文件名合法，损坏/非法动作记录被拒绝', async () => {
    const replayStore = new MemoryReplayStore();
    const session = createLocalRoom({
      storage: null,
      saveStore: null,
      replayStore,
      replayIdFactory: () => 'export-id',
      now: () => FIXED_NOW,
      seedFactory: () => 7,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session, undefined, 20_000);
    const replay = await waitForReplaySave(replayStore);
    session.dispose();

    const exported = serializeReplayExport(replay);
    const parsed = JSON.parse(exported) as Record<string, unknown>;
    expect(parsed.replayVersion).toBe(1);
    expect(parsed.id).toBe('export-id');
    expect(parsed.seed).toBe(7);
    expect(Array.isArray(parsed.actions)).toBe(true);
    expect((parsed.actions as unknown[]).length).toBe(replay.actions.length);
    expect(exported.endsWith('\n')).toBe(true);
    expect(replayFileName(replay)).toMatch(/^mahjong-replay-1-export-id\.json$/);

    expect(parseReplayRecord({ ...replay, replayVersion: 2 })).toBeNull();
    expect(parseReplayRecord({ ...replay, playedAt: 'bad-date' })).toBeNull();
    expect(parseReplayRecord({ ...replay, seed: 'x' })).toBeNull();
    expect(parseReplayRecord({ ...replay, humanSeat: 9 })).toBeNull();
    expect(parseReplayRecord({ ...replay, ruleConfig: { minFan: 1 } })).toBeNull();
    expect(parseReplayRecord({ ...replay, seats: [] })).toBeNull();
    expect(
      parseReplayRecord({
        ...replay,
        actions: [{ seat: 0, action: { type: 'discard', tile: 'not-a-tile' } }],
      }),
    ).toBeNull();
    expect(parseReplayRecord(null)).toBeNull();
    expect(parseReplayRecord('not-json')).toBeNull();

    // 结构合法但动作序列非法/未结束 -> 验证失败/状态重建抛错
    const illegal = clone(replay);
    illegal.actions = [{ seat: 0, action: { type: 'selfHu' } }];
    expect(verifyReplayRecord(illegal)).toBe(false);
    expect(() => replayStateAt(illegal, 1)).toThrow();
    const unfinished = clone(replay);
    unfinished.actions = [];
    expect(verifyReplayRecord(unfinished)).toBe(false);
    expect(() => replayStateAt(unfinished, 1)).toThrow();
    expect(() => replayStateAt(replay, -1)).toThrow();
  });

  it('回放列表按时间新到旧、最多 50 条、跳过损坏记录，清空/异常安全降级', async () => {
    const base = new MemoryReplayStore();
    const session = createLocalRoom({
      storage: null,
      saveStore: null,
      replayStore: base,
      replayIdFactory: () => 'base-replay',
      now: () => FIXED_NOW,
      seedFactory: () => 7,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session, undefined, 20_000);
    const record = await waitForReplaySave(base);
    session.dispose();

    const store = new MemoryReplayStore();
    const entries: unknown[] = [];
    for (let index = 0; index < 55; index += 1) {
      entries.push({
        ...clone(record),
        id: `replay-${index}`,
        playedAt: new Date(FIXED_NOW + index * 1000).toISOString(),
      });
    }
    entries.push({ ...clone(record), id: 'broken', actions: 'bad' });
    store.records = entries;
    const listed = await listLocalReplays(store);
    expect(listed).toHaveLength(50);
    expect(listed[0]?.id).toBe('replay-54');
    expect(listed[49]?.id).toBe('replay-5');
    expect(listed.some((item) => item.id === 'broken')).toBe(false);

    store.listError = new Error('列表失败');
    expect(await listLocalReplays(store)).toEqual([]);
    store.listError = null;
    store.clearError = new Error('清理失败');
    await expect(clearLocalReplays(store)).resolves.toBeUndefined();
    expect(store.clearCalls).toBe(1);
    store.clearError = null;
    await clearLocalReplays(store);
    expect(await listLocalReplays(store)).toEqual([]);

    expect(await listLocalReplays(null)).toEqual([]);
    await expect(clearLocalReplays(null)).resolves.toBeUndefined();
  });

  it('回放存储异常不影响牌局与本地摘要，且可继续下一局', async () => {
    const replayStore = new MemoryReplayStore();
    replayStore.saveError = new Error('配额不足');
    const session = createLocalRoom({
      storage: null,
      saveStore: null,
      replayStore,
      replayIdFactory: () => 'failing-replay',
      seedFactory: () => 17,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session, undefined, 20_000);
    expect(session.getSnapshot().status).toBe('settled');
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    session.returnToLobby();
    expect(session.getSnapshot().status).toBe('lobby');
    session.dispose();
  });
});

describe('FR-11 与 FR-09 续局兼容', () => {
  it('进行中刷新恢复 replayDraft 并继续采集为完整可回放记录', async () => {
    const saveStore = new MemorySaveStore();
    const replayStore = new MemoryReplayStore();
    const session = await loadLocalRoom({
      storage: null,
      saveStore,
      replayStore,
      replayIdFactory: () => 'draft-replay',
      now: () => FIXED_NOW,
      seedFactory: () => 23,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(session, 'easy');
    session.startGame();
    await playSomeHumanActions(session, 1);
    await waitFor(
      () => {
        const saved = saveStore.record as { replayDraft?: { actions?: unknown[] } } | null;
        return (saved?.replayDraft?.actions?.length ?? 0) > 0;
      },
      2000,
      '等待进行中回放草稿写入存档',
    );
    const savedRecord = saveStore.record as {
      replayDraft?: { actions: unknown[] };
    };
    const draftActionCount = savedRecord.replayDraft?.actions.length ?? 0;
    expect(draftActionCount).toBeGreaterThan(0);
    session.dispose();

    const restored = await loadLocalRoom({
      storage: null,
      saveStore,
      replayStore,
      now: () => FIXED_NOW + 60_000,
      seedFactory: () => 999,
      botRunner: createDirectBotRunner(),
    });
    expect(restored.getSnapshot().status).toBe('playing');
    await playHandToSettled(restored, undefined, 20_000);
    const replay = await waitForReplaySave(replayStore);
    expect(replay.id).toBe('draft-replay');
    expect(replay.actions.length).toBeGreaterThan(draftActionCount);
    expect(verifyReplayRecord(replay)).toBe(true);
    expect(replayStateAt(replay, replay.actions.length).settlement).toEqual(
      restored.getSnapshot().playerView?.settlement,
    );
    restored.dispose();
  });

  it('旧存档无 replayDraft 可恢复且不补录当前局，下一局开始正常采集', async () => {
    const legacySaveStore = new MemorySaveStore();
    const legacySession = createLocalRoom({
      storage: null,
      saveStore: legacySaveStore,
      replayStore: null,
      seedFactory: () => 31,
      now: () => FIXED_NOW,
      botRunner: createDirectBotRunner(),
    });
    fillAllBots(legacySession, 'easy');
    legacySession.startGame();
    await waitFor(() => {
      const saved = legacySaveStore.record as { room?: { status?: string } } | null;
      return saved?.room?.status === 'playing';
    }, 2000);
    const legacyRaw = clone(legacySaveStore.record) as Record<string, unknown>;
    delete legacyRaw.replayDraft;
    legacySession.dispose();

    const saveStore = new MemorySaveStore(legacyRaw);
    const replayStore = new MemoryReplayStore();
    const restored = await loadLocalRoom({
      storage: null,
      saveStore,
      replayStore,
      replayIdFactory: () => 'next-replay',
      now: () => FIXED_NOW + 60_000,
      seedFactory: () => 5,
      botRunner: createDirectBotRunner(),
    });
    expect(restored.getSnapshot().status).toBe('playing');
    await playHandToSettled(restored, undefined, 20_000);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    expect(replayStore.records).toHaveLength(0);

    restored.returnToLobby();
    await waitFor(() => {
      const saved = saveStore.record as { room?: { status?: string } } | null;
      return saved?.room?.status === 'lobby';
    }, 2000);
    restored.startGame();
    await waitFor(
      () => {
        const saved = saveStore.record as { replayDraft?: { id?: string; round?: number } } | null;
        return saved?.replayDraft?.id === 'next-replay' && saved.replayDraft.round === 2;
      },
      2000,
      '下一局应创建新的回放草稿',
    );
    restored.dispose();
  });
});
