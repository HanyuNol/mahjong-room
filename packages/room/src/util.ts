import type { SeatIndex } from '@mahjong/core';

export const SEAT_INDICES: readonly SeatIndex[] = [0, 1, 2, 3];

export function isSeatIndex(value: number): value is SeatIndex {
  return value === 0 || value === 1 || value === 2 || value === 3;
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
