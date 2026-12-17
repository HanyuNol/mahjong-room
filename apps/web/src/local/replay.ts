import {
  applyAction,
  createGame,
  isTile,
  isValidRuleConfig,
  type Action,
  type GameState,
  type RuleConfig,
  type SeatIndex,
  type SettlementResult,
  type Tile,
} from '@mahjong/core';
import { LOCAL_REPLAY_VERSION, MAX_LOCAL_REPLAYS, MAX_REPLAY_ACTIONS } from './constants';
import { resolveReplayStore } from './replayStore';
import type {
  LocalPublicSeat,
  LocalPublicSeats,
  LocalReplayRecord,
  ReplayAction,
  ReplayBase,
  ReplayDraft,
  ReplayStore,
} from './types';

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSeatIndexNumber(value: unknown): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isTileValue(value: unknown): value is Tile {
  return typeof value === 'string' && isTile(value);
}

function parseRuleConfig(value: unknown): RuleConfig | null {
  if (!isValidRuleConfig(value)) return null;
  return {
    minFan: value.minFan,
    allowMultipleWinners: false,
    allowRobbingKong: value.allowRobbingKong,
  };
}

function parsePublicSeat(value: unknown): LocalPublicSeat | null {
  if (!isRecordObject(value)) return null;
  if (value.kind === 'empty') return { kind: 'empty' };
  if (value.kind === 'human') {
    return typeof value.name === 'string' ? { kind: 'human', name: value.name } : null;
  }
  if (value.kind === 'bot') {
    if (
      typeof value.botId !== 'string' ||
      typeof value.name !== 'string' ||
      (value.difficulty !== 'easy' && value.difficulty !== 'normal' && value.difficulty !== 'hard')
    ) {
      return null;
    }
    return {
      kind: 'bot',
      botId: value.botId,
      name: value.name,
      difficulty: value.difficulty,
    };
  }
  return null;
}

function parsePublicSeats(value: unknown): LocalPublicSeats | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const seats: LocalPublicSeat[] = [];
  for (const item of value) {
    const parsed = parsePublicSeat(item);
    if (parsed === null) return null;
    seats.push(parsed);
  }
  return [seats[0]!, seats[1]!, seats[2]!, seats[3]!];
}

function parseAction(value: unknown): Action | null {
  if (!isRecordObject(value)) return null;
  if (value.type === 'discard') {
    return isTileValue(value.tile) ? { type: 'discard', tile: value.tile } : null;
  }
  if (value.type === 'selfHu') return { type: 'selfHu' };
  if (value.type === 'selfGang') {
    if ((value.gangKind === 'concealed' || value.gangKind === 'added') && isTileValue(value.tile)) {
      return { type: 'selfGang', gangKind: value.gangKind, tile: value.tile };
    }
    return null;
  }
  if (value.type === 'claim') {
    if (!isRecordObject(value.claim)) return null;
    const claim = value.claim;
    if (claim.kind === 'hu') return { type: 'claim', claim: { kind: 'hu' } };
    if (claim.kind === 'gang') return { type: 'claim', claim: { kind: 'gang' } };
    if (claim.kind === 'peng') return { type: 'claim', claim: { kind: 'peng' } };
    if (claim.kind === 'pass') return { type: 'claim', claim: { kind: 'pass' } };
    if (
      claim.kind === 'chi' &&
      Array.isArray(claim.tiles) &&
      claim.tiles.length === 2 &&
      isTileValue(claim.tiles[0]) &&
      isTileValue(claim.tiles[1])
    ) {
      return {
        type: 'claim',
        claim: { kind: 'chi', tiles: [claim.tiles[0], claim.tiles[1]] },
      };
    }
  }
  return null;
}

function parseReplayActions(value: unknown): ReplayAction[] | null {
  if (!Array.isArray(value) || value.length > MAX_REPLAY_ACTIONS) return null;
  const actions: ReplayAction[] = [];
  for (const item of value) {
    if (!isRecordObject(item) || !isSeatIndexNumber(item.seat)) return null;
    const action = parseAction(item.action);
    if (action === null) return null;
    actions.push({ seat: item.seat, action });
  }
  return actions;
}

function cloneJsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function parseReplayBase(candidate: Record<string, unknown>): ReplayBase | null {
  if (
    typeof candidate.id !== 'string' ||
    candidate.id.trim().length === 0 ||
    candidate.id.length > 128
  ) {
    return null;
  }
  if (
    typeof candidate.round !== 'number' ||
    !Number.isInteger(candidate.round) ||
    candidate.round < 1
  ) {
    return null;
  }
  if (!isSeatIndexNumber(candidate.humanSeat)) return null;
  const ruleConfig = parseRuleConfig(candidate.ruleConfig);
  if (ruleConfig === null) return null;
  if (
    typeof candidate.seed !== 'number' ||
    !Number.isFinite(candidate.seed) ||
    !Number.isInteger(candidate.seed)
  ) {
    return null;
  }
  if (!isSeatIndexNumber(candidate.dealerSeat)) return null;
  const seats = parsePublicSeats(candidate.seats);
  if (seats === null) return null;
  const actions = parseReplayActions(candidate.actions);
  if (actions === null) return null;
  return {
    id: candidate.id,
    round: candidate.round,
    humanSeat: candidate.humanSeat,
    ruleConfig,
    seed: candidate.seed,
    dealerSeat: candidate.dealerSeat,
    seats,
    actions,
  };
}

/** 严格校验一条已完成的本地回放记录；不合法返回 null。 */
export function parseReplayRecord(raw: unknown): LocalReplayRecord | null {
  if (!isRecordObject(raw)) return null;
  let candidate: unknown;
  try {
    candidate = JSON.parse(JSON.stringify(raw));
  } catch {
    return null;
  }
  if (!isRecordObject(candidate) || candidate.replayVersion !== LOCAL_REPLAY_VERSION) return null;
  if (typeof candidate.playedAt !== 'string' || Number.isNaN(Date.parse(candidate.playedAt))) {
    return null;
  }
  const base = parseReplayBase(candidate);
  if (base === null) return null;
  return {
    replayVersion: LOCAL_REPLAY_VERSION,
    playedAt: candidate.playedAt,
    ...base,
  };
}

/** 校验 FR-09 存档中的进行中回放草稿；不合法返回 null。 */
export function parseReplayDraft(raw: unknown): ReplayDraft | null {
  if (!isRecordObject(raw)) return null;
  let candidate: unknown;
  try {
    candidate = JSON.parse(JSON.stringify(raw));
  } catch {
    return null;
  }
  if (!isRecordObject(candidate)) return null;
  if (typeof candidate.startedAt !== 'string' || Number.isNaN(Date.parse(candidate.startedAt))) {
    return null;
  }
  const base = parseReplayBase(candidate);
  if (base === null) return null;
  return { startedAt: candidate.startedAt, ...base };
}

export function createReplayId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `replay-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

export function replayStepCount(record: LocalReplayRecord): number {
  return record.actions.length;
}

/** 从开局重建回放第 step 步后的 GameState（0 = 开局庄家摸牌后）。 */
export function replayStateAt(record: LocalReplayRecord, step: number): GameState {
  if (!Number.isInteger(step) || step < 0 || step > record.actions.length) {
    throw new RangeError('回放步骤超出范围');
  }
  let state = createGame(record.ruleConfig, record.seed, record.dealerSeat);
  for (let index = 0; index < step; index += 1) {
    const entry = record.actions[index]!;
    state = applyAction(state, entry.seat, entry.action).state;
  }
  return state;
}

/** 一次性重建 0..actions.length 的全部状态，适合播放器/验证使用。 */
export function buildReplayStates(record: LocalReplayRecord): GameState[] {
  let state = createGame(record.ruleConfig, record.seed, record.dealerSeat);
  const states: GameState[] = [state];
  for (const entry of record.actions) {
    state = applyAction(state, entry.seat, entry.action).state;
    states.push(state);
  }
  return states;
}

/** 完整重放成功且到达合法结算时返回 true。 */
export function verifyReplayRecord(record: LocalReplayRecord): boolean {
  try {
    const finalState = replayStateAt(record, record.actions.length);
    return finalState.phase === 'ended' && finalState.settlement !== null;
  } catch {
    return false;
  }
}

export function replayFinalSettlement(record: LocalReplayRecord): SettlementResult | null {
  try {
    const states = buildReplayStates(record);
    const finalState = states[states.length - 1]!;
    return finalState.phase === 'ended' ? finalState.settlement : null;
  } catch {
    return null;
  }
}

export function serializeReplayExport(record: LocalReplayRecord): string {
  const parsed = parseReplayRecord(record);
  const target = parsed ?? cloneJsonValue(record);
  return `${JSON.stringify(target, null, 2)}\n`;
}

export function replayFileName(record: LocalReplayRecord): string {
  const safeId = record.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);
  return `mahjong-replay-${record.round}-${safeId}.json`;
}

/** 列出本地回放（已解析、按 playedAt 新到旧、最多 50 条）；存储异常/损坏安全降级。 */
export async function listLocalReplays(store?: ReplayStore | null): Promise<LocalReplayRecord[]> {
  const target = resolveReplayStore(store);
  if (target === null) return [];
  let rawList: unknown[];
  try {
    rawList = await target.list();
  } catch {
    return [];
  }
  if (!Array.isArray(rawList)) return [];
  const records: LocalReplayRecord[] = [];
  for (const raw of rawList) {
    const parsed = parseReplayRecord(raw);
    if (parsed !== null) records.push(parsed);
  }
  records.sort((first, second) => {
    const timeDiff = Date.parse(second.playedAt) - Date.parse(first.playedAt);
    if (timeDiff !== 0) return timeDiff;
    return first.id.localeCompare(second.id);
  });
  return records.slice(0, MAX_LOCAL_REPLAYS);
}

export async function clearLocalReplays(store?: ReplayStore | null): Promise<void> {
  const target = resolveReplayStore(store);
  if (target === null) return;
  try {
    await target.clear();
  } catch {
    // 清理失败不阻塞 UI
  }
}
