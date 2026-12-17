import {
  isValidRuleConfig,
  type FanItem,
  type SeatIndex,
  type SettlementResult,
  type WinSettlement,
} from '@mahjong/core';
import { MATCH_RECORDS_STORAGE_KEY, MAX_LOCAL_MATCH_RECORDS } from './constants';
import { resolveStorage } from './storage';
import type { LocalMatchRecord, LocalPublicSeat, LocalStorageLike } from './types';
import { cloneJson } from './util';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSeatIndexValue(value: unknown): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

function isScoreTuple(value: unknown): value is [number, number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item))
  );
}

function isFanItem(value: unknown): value is FanItem {
  return (
    isObject(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.fan === 'number' &&
    Number.isFinite(value.fan)
  );
}

function isWinSettlement(value: unknown): value is WinSettlement {
  if (!isObject(value)) return false;
  return (
    isSeatIndexValue(value.seat) &&
    (value.winType === 'self_draw' ||
      value.winType === 'discard' ||
      value.winType === 'robbing_kong') &&
    typeof value.winningTile === 'string' &&
    (value.fromSeat === null || isSeatIndexValue(value.fromSeat)) &&
    Array.isArray(value.fanItems) &&
    value.fanItems.every(isFanItem) &&
    typeof value.totalFan === 'number' &&
    Number.isFinite(value.totalFan) &&
    typeof value.basePoints === 'number' &&
    Number.isFinite(value.basePoints) &&
    isScoreTuple(value.scoreChanges)
  );
}

function isSettlementResult(value: unknown): value is SettlementResult {
  if (!isObject(value)) return false;
  if (value.type !== 'win' && value.type !== 'draw') return false;
  if (!isScoreTuple(value.scoreChanges) || !isSeatIndexValue(value.nextDealerSeat)) {
    return false;
  }
  if (value.type === 'draw') return value.winner === null;
  return isWinSettlement(value.winner);
}

function isLocalPublicSeat(value: unknown): value is LocalPublicSeat {
  if (!isObject(value)) return false;
  if (value.kind === 'empty') return true;
  if (value.kind === 'human') return typeof value.name === 'string';
  if (value.kind === 'bot') {
    return (
      typeof value.botId === 'string' &&
      typeof value.name === 'string' &&
      (value.difficulty === 'easy' || value.difficulty === 'normal' || value.difficulty === 'hard')
    );
  }
  return false;
}

function isLocalMatchRecord(value: unknown): value is LocalMatchRecord {
  if (!isObject(value)) return false;
  return (
    typeof value.playedAt === 'string' &&
    typeof value.round === 'number' &&
    Number.isInteger(value.round) &&
    value.round >= 0 &&
    isSeatIndexValue(value.humanSeat) &&
    Array.isArray(value.seats) &&
    value.seats.length === 4 &&
    value.seats.every(isLocalPublicSeat) &&
    isSettlementResult(value.settlement) &&
    isScoreTuple(value.scores) &&
    (value.ruleConfig === undefined || isValidRuleConfig(value.ruleConfig))
  );
}

function readChronological(target: LocalStorageLike): LocalMatchRecord[] {
  let raw: string | null;
  try {
    raw = target.getItem(MATCH_RECORDS_STORAGE_KEY);
  } catch {
    return [];
  }
  if (raw === null) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isLocalMatchRecord).map((record) => cloneJson(record));
}

/** 返回按时间从新到旧的本地对局记录副本；损坏或不可用时返回空列表。 */
export function listLocalMatchRecords(storage?: LocalStorageLike | null): LocalMatchRecord[] {
  const target = resolveStorage(storage);
  if (!target) return [];
  const records = readChronological(target);
  return records.slice(-MAX_LOCAL_MATCH_RECORDS).reverse();
}

/** 追加一条记录（最多保留最近 50 条）；写入失败时降级，不抛给调用方。 */
export function appendLocalMatchRecord(
  record: LocalMatchRecord,
  storage?: LocalStorageLike | null,
): void {
  const target = resolveStorage(storage);
  if (!target) return;
  const existing = readChronological(target);
  const next = [...existing, cloneJson(record)].slice(-MAX_LOCAL_MATCH_RECORDS);
  try {
    target.setItem(MATCH_RECORDS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 配额不足或存储被禁用时允许记录丢失，不阻塞牌局
  }
}

export function clearLocalMatchRecords(storage?: LocalStorageLike | null): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(MATCH_RECORDS_STORAGE_KEY, '[]');
  } catch {
    // 存储不可用时不阻塞调用方
  }
}
