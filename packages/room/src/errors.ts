import type { RoomErrorCode } from './types';

export class RoomRuleError extends Error {
  readonly code: RoomErrorCode;

  constructor(code: RoomErrorCode, message: string) {
    super(message);
    this.name = 'RoomRuleError';
    this.code = code;
  }
}

export function isRoomRuleError(error: unknown): error is RoomRuleError {
  return error instanceof RoomRuleError;
}
