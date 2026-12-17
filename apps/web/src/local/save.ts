import { assertValidGameState, isValidRuleConfig } from '@mahjong/core';
import { assertValidRoomState, type RoomState } from '@mahjong/room';
import { LOCAL_HUMAN_ID, LOCAL_ROOM_CODE } from './constants';
import { parseReplayDraft } from './replay';
import type { LocalSaveRecord } from './types';

export const LOCAL_SAVE_DB_NAME = 'mahjong-local';
export const LOCAL_SAVE_STORE_NAME = 'saves';
export const LOCAL_SAVE_KEY = 'current';
export const LOCAL_SAVE_VERSION = 1;

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** 严格校验版本化本地存档；任何字段/不变量不合法返回 null。 */
export function parseLocalSave(raw: unknown): LocalSaveRecord | null {
  if (!isRecordObject(raw)) return null;
  let candidate: unknown;
  try {
    candidate = JSON.parse(JSON.stringify(raw));
  } catch {
    return null;
  }
  if (!isRecordObject(candidate)) return null;

  if (candidate.saveVersion !== LOCAL_SAVE_VERSION) return null;
  if (typeof candidate.savedAt !== 'string' || Number.isNaN(Date.parse(candidate.savedAt))) {
    return null;
  }
  if (
    typeof candidate.decisionCounter !== 'number' ||
    !Number.isInteger(candidate.decisionCounter) ||
    candidate.decisionCounter < 0
  ) {
    return null;
  }
  if (
    !Array.isArray(candidate.recordedRounds) ||
    !candidate.recordedRounds.every(
      (round): round is number =>
        typeof round === 'number' && Number.isInteger(round) && round >= 1,
    )
  ) {
    return null;
  }
  if (!isRecordObject(candidate.room)) return null;
  const room = candidate.room as unknown as RoomState;

  try {
    assertValidRoomState(room);
  } catch {
    return null;
  }
  if (room.code !== LOCAL_ROOM_CODE || room.status === 'closed') return null;
  const config = room.ruleConfig;
  if (!isValidRuleConfig(config)) {
    return null;
  }

  let humanSeat: number | null = null;
  let humanCount = 0;
  for (let seatIndex = 0; seatIndex < room.seats.length; seatIndex += 1) {
    const occupant = room.seats[seatIndex]!;
    if (occupant.kind !== 'human') continue;
    humanCount += 1;
    if (occupant.playerId !== LOCAL_HUMAN_ID || !occupant.connected) return null;
    humanSeat = seatIndex;
  }
  if (humanCount !== 1 || humanSeat === null || room.hostSeat !== humanSeat) {
    return null;
  }
  if (room.game !== null) {
    try {
      assertValidGameState(room.game);
    } catch {
      return null;
    }
  }

  const recordedRounds = [...new Set(candidate.recordedRounds)].sort((a, b) => a - b);
  if (recordedRounds.some((round) => round > room.round)) return null;

  const parsed: LocalSaveRecord = {
    saveVersion: LOCAL_SAVE_VERSION,
    savedAt: candidate.savedAt,
    room,
    decisionCounter: candidate.decisionCounter,
    recordedRounds,
  };
  if (candidate.replayDraft !== undefined) {
    const draft = parseReplayDraft(candidate.replayDraft);
    if (
      draft === null ||
      room.status !== 'playing' ||
      draft.round !== room.round ||
      draft.humanSeat !== humanSeat
    ) {
      return null;
    }
    parsed.replayDraft = draft;
  }
  return parsed;
}
