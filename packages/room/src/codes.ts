import { RoomRuleError } from './errors';

export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

const ROOM_CODE_PATTERN = new RegExp(`^[${ROOM_CODE_ALPHABET}]{${ROOM_CODE_LENGTH}}$`);

/** 去除首尾空白并转为大写；不负责判断合法性。 */
export function normalizeRoomCode(code: string): string {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

/** 输入先规范化再校验：6 位、去除易混字符 I/O/0/1 的大写字母数字。 */
export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_PATTERN.test(normalizeRoomCode(code));
}

export function requireValidRoomCode(code: string): string {
  const normalized = normalizeRoomCode(code);
  if (!ROOM_CODE_PATTERN.test(normalized)) {
    throw new RoomRuleError(
      'INVALID_ROOM_CODE',
      '房间码必须为 6 位字母数字（不含 I/O/0/1），例如 HJK234',
    );
  }
  return normalized;
}
