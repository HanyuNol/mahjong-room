import { describe, expect, it } from 'vitest';
import { createRuleConfig, DEFAULT_RULE_CONFIG, type RuleConfig } from '@mahjong/core';
import type { BotRequest, BotResponse } from '@mahjong/ai';
import {
  clearLocalMatchRecords,
  createLocalRoom,
  listLocalMatchRecords,
  loadLocalRoom,
  parseLocalSave,
  parseReplayDraft,
  parseReplayRecord,
  replayStateAt,
  type LocalBotRunner,
  type LocalMatchRecord,
  type LocalReplayRecord,
  type LocalRoomOptions,
  type LocalSaveRecord,
  type LocalSaveStore,
  type ReplayStore,
} from '../src/local';
import { createDirectBotRunner } from '../src/local/directBotRunner';
import { appendLocalMatchRecord } from '../src/local/records';
import { createMemoryStorage, fillAllBots, playHandToSettled, waitFor } from './testUtils';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

class MemorySaveStore implements LocalSaveStore {
  record: unknown = null;
  async load(): Promise<unknown> {
    return this.record === null ? null : clone(this.record);
  }
  async save(record: LocalSaveRecord): Promise<void> {
    this.record = clone(record);
  }
  async clear(): Promise<void> {
    this.record = null;
  }
}

class MemoryReplayStore implements ReplayStore {
  records: unknown[] = [];
  async list(): Promise<unknown[]> {
    return clone(this.records);
  }
  async load(id: string): Promise<unknown> {
    const found = this.records.find(
      (item) => typeof item === 'object' && item !== null && (item as { id?: unknown }).id === id,
    );
    return found === undefined ? null : clone(found);
  }
  async save(record: LocalReplayRecord): Promise<void> {
    this.records.push(clone(record));
  }
  async clear(): Promise<void> {
    this.records = [];
  }
}

function baseOptions(overrides: Partial<LocalRoomOptions> = {}): LocalRoomOptions {
  return {
    storage: null,
    saveStore: null,
    replayStore: null,
    now: () => Date.UTC(2026, 11, 18, 12, 0, 0),
    seedFactory: () => 20261218,
    botRunner: createDirectBotRunner(),
    ...overrides,
  };
}

function createRecord(ruleConfig?: RuleConfig): LocalMatchRecord {
  return {
    playedAt: '2026-12-18T12:00:00.000Z',
    round: 1,
    humanSeat: 0,
    seats: [
      { kind: 'human', name: '本地玩家' },
      { kind: 'bot', botId: 'bot-1', name: '人机2', difficulty: 'easy' },
      { kind: 'bot', botId: 'bot-2', name: '人机3', difficulty: 'easy' },
      { kind: 'bot', botId: 'bot-3', name: '人机4', difficulty: 'easy' },
    ],
    settlement: {
      type: 'draw',
      winner: null,
      scoreChanges: [0, 0, 0, 0],
      nextDealerSeat: 1,
    },
    scores: [0, 0, 0, 0],
    ...(ruleConfig === undefined ? {} : { ruleConfig }),
  };
}

describe('本地规则变体（FR-13）', () => {
  it('默认标准国标；大厅可改规则，对局中锁定，返回大厅后可切换', async () => {
    const session = createLocalRoom(baseOptions());
    expect(session.getSnapshot().ruleConfig).toEqual(DEFAULT_RULE_CONFIG);

    const casual = createRuleConfig('casual', { allowRobbingKong: false });
    session.setRuleConfig(casual);
    expect(session.getSnapshot().ruleConfig).toEqual(casual);

    expect(() =>
      session.setRuleConfig({ minFan: 2, allowMultipleWinners: false, allowRobbingKong: true }),
    ).toThrow(/规则配置/);
    expect(session.getSnapshot().ruleConfig).toEqual(casual);

    fillAllBots(session, 'easy');
    session.startGame();
    expect(session.getSnapshot().status).toBe('playing');
    const open = createRuleConfig('open');
    expect(() => session.setRuleConfig(open)).toThrow(/大厅/);

    await playHandToSettled(session);
    expect(session.getSnapshot().status).toBe('settled');
    expect(() => session.setRuleConfig(open)).toThrow(/大厅/);
    session.returnToLobby();
    expect(session.getSnapshot().ruleConfig).toEqual(casual);

    session.setRuleConfig(open);
    expect(session.getSnapshot().ruleConfig).toEqual(open);
    session.startGame();
    expect(session.getSnapshot().ruleConfig).toEqual(open);
    session.dispose();
  });

  it('存档保存/恢复变体规则；旧标准存档仍兼容，非法规则存档拒绝', async () => {
    const store = new MemorySaveStore();
    const session = createLocalRoom(baseOptions({ saveStore: store }));
    const variant = createRuleConfig('casual', { allowRobbingKong: false });
    session.setRuleConfig(variant);
    fillAllBots(session, 'easy');
    session.startGame();
    await waitFor(() => {
      const saved = store.record as LocalSaveRecord | null;
      return saved?.room.status === 'playing' && saved.room.ruleConfig.minFan === 4;
    });
    session.dispose();

    const restored = await loadLocalRoom(baseOptions({ saveStore: store }));
    expect(restored.getSnapshot().ruleConfig).toEqual(variant);
    expect(restored.getSnapshot().status).toBe('playing');
    restored.dispose();

    const saved = store.record as LocalSaveRecord;
    const standardSave = clone(saved);
    standardSave.room.ruleConfig = { ...DEFAULT_RULE_CONFIG };
    expect(parseLocalSave(standardSave)?.room.ruleConfig).toEqual(DEFAULT_RULE_CONFIG);

    const invalidSave = clone(saved);
    invalidSave.room.ruleConfig = {
      minFan: 2,
      allowMultipleWinners: false,
      allowRobbingKong: true,
    };
    expect(parseLocalSave(invalidSave)).toBeNull();

    const invalidMulti = clone(saved);
    invalidMulti.room.ruleConfig = {
      minFan: 8,
      allowMultipleWinners: true,
      allowRobbingKong: true,
    };
    expect(parseLocalSave(invalidMulti)).toBeNull();
  });

  it('回放与草稿接受合法规则预设并确定性重建；拒绝非法门槛', async () => {
    const replayStore = new MemoryReplayStore();
    const session = createLocalRoom(baseOptions({ replayStore }));
    const variant = createRuleConfig('open', { allowRobbingKong: false });
    session.setRuleConfig(variant);
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session);
    await waitFor(() => replayStore.records.length > 0, 3000, '等待变体回放保存超时');
    const record = parseReplayRecord(replayStore.records[0]);
    expect(record).not.toBeNull();
    expect(record!.ruleConfig).toEqual(variant);
    const finalState = replayStateAt(record!, record!.actions.length);
    expect(finalState.phase).toBe('ended');
    expect(finalState.config).toEqual(variant);

    expect(
      parseReplayRecord({
        ...record,
        ruleConfig: { minFan: 2, allowMultipleWinners: false, allowRobbingKong: true },
      }),
    ).toBeNull();
    expect(
      parseReplayRecord({
        ...record,
        ruleConfig: { minFan: 8, allowMultipleWinners: true, allowRobbingKong: true },
      }),
    ).toBeNull();
    const standard = parseReplayRecord({
      ...record,
      ruleConfig: { ...DEFAULT_RULE_CONFIG },
    });
    expect(standard?.ruleConfig).toEqual(DEFAULT_RULE_CONFIG);

    const draft = {
      id: 'replay-draft-1',
      startedAt: '2026-12-18T12:00:00.000Z',
      round: 1,
      humanSeat: 0 as const,
      ruleConfig: variant,
      seed: 7,
      dealerSeat: 0 as const,
      seats: record!.seats,
      actions: [] as [],
    };
    expect(parseReplayDraft(draft)?.ruleConfig).toEqual(variant);
    expect(parseReplayDraft({ ...draft, ruleConfig: { minFan: 6 } })).toBeNull();
    session.dispose();
  });

  it('本地对局记录可选 ruleConfig：新记录保存、旧记录兼容、非法规则跳过', () => {
    const storage = createMemoryStorage();
    const legacy = createRecord();
    const variant = createRecord(createRuleConfig('open', { allowRobbingKong: false }));
    const broken = {
      ...createRecord(),
      ruleConfig: { minFan: 2, allowMultipleWinners: false, allowRobbingKong: true },
    };
    storage.setItem('mahjong.local.matchRecords', JSON.stringify([legacy, broken, variant]));
    const records = listLocalMatchRecords(storage);
    expect(records).toHaveLength(2);
    expect(records[0]?.ruleConfig).toEqual(createRuleConfig('open', { allowRobbingKong: false }));
    expect(records[1]?.ruleConfig).toBeUndefined();

    appendLocalMatchRecord(variant, storage);
    expect(listLocalMatchRecords(storage)).toHaveLength(3);
    clearLocalMatchRecords(storage);
    expect(listLocalMatchRecords(storage)).toEqual([]);
  });

  it('本地人机请求携带当前房间 minFan', async () => {
    const requests: BotRequest[] = [];
    const direct = createDirectBotRunner();
    const runner: LocalBotRunner = {
      request(request, timeoutMs): Promise<BotResponse> {
        requests.push(request);
        return direct.request(request, timeoutMs);
      },
      dispose(): void {
        direct.dispose();
      },
    };
    const session = createLocalRoom(baseOptions({ botRunner: runner }));
    session.setRuleConfig(createRuleConfig('casual'));
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session);
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.minFan).toBe(4);
    }
    expect(session.getSnapshot().status).toBe('settled');
    session.dispose();
  });

  it('本地对局记录由会话写入当前规则配置', async () => {
    const storage = createMemoryStorage();
    const session = createLocalRoom(baseOptions({ storage }));
    const variant = createRuleConfig('casual');
    session.setRuleConfig(variant);
    fillAllBots(session, 'easy');
    session.startGame();
    await playHandToSettled(session);
    const records = listLocalMatchRecords(storage);
    expect(records).toHaveLength(1);
    expect(records[0]?.ruleConfig).toEqual(variant);
    session.dispose();
  });
});
