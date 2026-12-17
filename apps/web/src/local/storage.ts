import { isValidName, normalizeName } from '@mahjong/room';
import { DEFAULT_NICKNAME, NICKNAME_STORAGE_KEY } from './constants';
import type { LocalStorageLike } from './types';

/** 解析本地存储：显式对象直接使用；null 明确禁用；未提供时尝试浏览器 localStorage。 */
export function resolveStorage(storage?: LocalStorageLike | null): LocalStorageLike | null {
  if (storage === null) return null;
  if (storage !== undefined) return storage;
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readSavedNickname(storage?: LocalStorageLike | null): string {
  const target = resolveStorage(storage);
  if (!target) return DEFAULT_NICKNAME;
  try {
    const raw = target.getItem(NICKNAME_STORAGE_KEY);
    if (raw !== null && isValidName(raw)) {
      return normalizeName(raw);
    }
  } catch {
    // 本地存储不可用时按未保存昵称处理
  }
  return DEFAULT_NICKNAME;
}

export function saveNickname(name: string, storage?: LocalStorageLike | null): void {
  const target = resolveStorage(storage);
  if (!target) return;
  try {
    target.setItem(NICKNAME_STORAGE_KEY, name);
  } catch {
    // 写入失败时降级为仅当前会话有效，不影响房间与牌局
  }
}
