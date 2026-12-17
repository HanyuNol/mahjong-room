import { isValidRuleConfig, type RuleConfig } from '@mahjong/core';
import {
  isBotDifficultyValue,
  isSeatIndexValue,
  type HandFanItem,
  type HandSeatSummaries,
  type HandSeatSummary,
  type HandSettlementResult,
  type HandWinSettlement,
  type OnlineHandRecord,
} from '@mahjong/protocol';

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberTuple4(value: unknown): value is [number, number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item))
  );
}

function parseFanItem(value: unknown): HandFanItem | null {
  if (!isRecordObject(value)) return null;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  if (typeof value.fan !== 'number' || !Number.isFinite(value.fan)) return null;
  return { id: value.id, name: value.name, fan: value.fan };
}

function parseWinSettlement(value: unknown): HandWinSettlement | null {
  if (!isRecordObject(value)) return null;
  if (!isSeatIndexValue(value.seat)) return null;
  if (
    value.winType !== 'self_draw' &&
    value.winType !== 'discard' &&
    value.winType !== 'robbing_kong'
  ) {
    return null;
  }
  if (typeof value.winningTile !== 'string') return null;
  if (value.fromSeat !== null && !isSeatIndexValue(value.fromSeat)) return null;
  if (!Array.isArray(value.fanItems)) return null;
  const fanItems: HandFanItem[] = [];
  for (const item of value.fanItems) {
    const parsed = parseFanItem(item);
    if (parsed === null) return null;
    fanItems.push(parsed);
  }
  if (typeof value.totalFan !== 'number' || !Number.isFinite(value.totalFan)) return null;
  if (typeof value.basePoints !== 'number' || !Number.isFinite(value.basePoints)) return null;
  if (!isNumberTuple4(value.scoreChanges)) return null;
  return {
    seat: value.seat,
    winType: value.winType,
    winningTile: value.winningTile,
    fromSeat: value.fromSeat,
    fanItems,
    totalFan: value.totalFan,
    basePoints: value.basePoints,
    scoreChanges: value.scoreChanges,
  };
}

function parseSettlement(value: unknown): HandSettlementResult | null {
  if (!isRecordObject(value)) return null;
  if (value.type !== 'win' && value.type !== 'draw') return null;
  if (!isNumberTuple4(value.scoreChanges)) return null;
  if (!isSeatIndexValue(value.nextDealerSeat)) return null;
  if (value.type === 'draw') {
    if (value.winner !== null) return null;
    return {
      type: 'draw',
      winner: null,
      scoreChanges: value.scoreChanges,
      nextDealerSeat: value.nextDealerSeat,
    };
  }
  const winner = parseWinSettlement(value.winner);
  if (winner === null) return null;
  return {
    type: 'win',
    winner,
    scoreChanges: value.scoreChanges,
    nextDealerSeat: value.nextDealerSeat,
  };
}

function parseSeatSummary(value: unknown): HandSeatSummary | null {
  if (!isRecordObject(value)) return null;
  if (value.kind === 'empty') return { kind: 'empty' };
  if (value.kind === 'human') {
    return typeof value.name === 'string' ? { kind: 'human', name: value.name } : null;
  }
  if (value.kind === 'bot') {
    if (typeof value.name !== 'string' || !isBotDifficultyValue(value.difficulty)) return null;
    return { kind: 'bot', name: value.name, difficulty: value.difficulty };
  }
  return null;
}

function parseSeats(value: unknown): HandSeatSummaries | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const seats: HandSeatSummary[] = [];
  for (const item of value) {
    const parsed = parseSeatSummary(item);
    if (parsed === null) return null;
    seats.push(parsed);
  }
  return [seats[0]!, seats[1]!, seats[2]!, seats[3]!];
}

export function parseOnlineHandRecord(value: unknown): OnlineHandRecord | null {
  if (!isRecordObject(value)) return null;
  if (typeof value.round !== 'number' || !Number.isInteger(value.round) || value.round < 0) {
    return null;
  }
  if (typeof value.playedAt !== 'string' || Number.isNaN(Date.parse(value.playedAt))) {
    return null;
  }
  if (!isValidRuleConfig(value.ruleConfig)) return null;
  if (!isSeatIndexValue(value.dealerSeat)) return null;
  const settlement = parseSettlement(value.settlement);
  if (settlement === null) return null;
  const seats = parseSeats(value.seats);
  if (seats === null) return null;
  if (!isNumberTuple4(value.scores)) return null;
  const ruleConfig: RuleConfig = {
    minFan: value.ruleConfig.minFan,
    allowMultipleWinners: false,
    allowRobbingKong: value.ruleConfig.allowRobbingKong,
  };
  return {
    round: value.round,
    playedAt: value.playedAt,
    ruleConfig,
    dealerSeat: value.dealerSeat,
    settlement,
    seats,
    scores: value.scores,
  };
}

/** 解析房间公开 Schema 的 handHistoryJson；损坏或非数组安全降级为 []，非法条目跳过。 */
export function parseHandHistoryJson(raw: unknown): OnlineHandRecord[] {
  if (typeof raw !== 'string' || raw.trim().length === 0) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const records: OnlineHandRecord[] = [];
  for (const item of parsed) {
    const record = parseOnlineHandRecord(item);
    if (record !== null) records.push(record);
  }
  return records;
}
