import { RoomRuleError } from './errors';
import type { RoomSeats } from './types';
import { SEAT_INDICES } from './util';

function hasControlChar(value: string): boolean {
  for (const char of value) {
    const codePoint = char.codePointAt(0)!;
    if (codePoint <= 0x1f || (codePoint >= 0x7f && codePoint <= 0x9f)) {
      return true;
    }
  }
  return false;
}

export function normalizeName(name: string): string {
  return typeof name === 'string' ? name.trim() : '';
}

/** 昵称去空白后 1–16 个 Unicode 码点，不含控制字符。 */
export function isValidName(name: string): boolean {
  const normalized = normalizeName(name);
  const length = [...normalized].length;
  return length >= 1 && length <= 16 && !hasControlChar(normalized);
}

export function requireValidName(name: string): string {
  const normalized = normalizeName(name);
  if (!isValidName(normalized)) {
    throw new RoomRuleError('INVALID_NAME', '昵称需为 1–16 个字符且不能包含控制字符');
  }
  return normalized;
}

export function assertNameNotTaken(seats: RoomSeats, name: string, excludeSeat?: number): void {
  for (const seat of SEAT_INDICES) {
    if (excludeSeat !== undefined && seat === excludeSeat) continue;
    const occupant = seats[seat];
    if (occupant.kind === 'human' && occupant.name === name) {
      throw new RoomRuleError('NAME_TAKEN', '房间内已有同名玩家');
    }
  }
}
