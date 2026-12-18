import { isValidRoomCode, normalizeRoomCode } from '@mahjong/room';

export const RESUME_STORAGE_KEY = 'mahjong.online.resume';

export interface ResumeSession {
  roomCode: string;
  reconnectToken: string;
}

export interface ResumeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

function resolveBrowserStorage(kind: 'localStorage' | 'sessionStorage'): ResumeStorageLike | null {
  try {
    if (kind === 'localStorage') {
      if (typeof localStorage === 'undefined') return null;
      return localStorage;
    }
    if (typeof sessionStorage === 'undefined') return null;
    return sessionStorage;
  } catch {
    return null;
  }
}

function resolveResumeStorage(storage?: ResumeStorageLike | null): ResumeStorageLike | null {
  if (storage === null) return null;
  if (storage !== undefined) return storage;
  return resolveBrowserStorage('localStorage');
}

function parseResume(raw: string | null): ResumeSession | null {
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null) return null;
    const candidate = parsed as { roomCode?: unknown; reconnectToken?: unknown };
    if (typeof candidate.roomCode !== 'string' || typeof candidate.reconnectToken !== 'string') {
      return null;
    }
    const roomCode = normalizeRoomCode(candidate.roomCode);
    if (!isValidRoomCode(roomCode) || candidate.reconnectToken.length === 0) return null;
    return { roomCode, reconnectToken: candidate.reconnectToken };
  } catch {
    return null;
  }
}

function removeFromStorage(target: ResumeStorageLike | null): void {
  if (target === null) return;
  try {
    if (typeof target.removeItem === 'function') {
      target.removeItem(RESUME_STORAGE_KEY);
    } else {
      target.setItem(RESUME_STORAGE_KEY, '');
    }
  } catch {
    // 忽略清理失败
  }
}

/**
 * 读取重连记录（默认 localStorage，兼容读取旧版 sessionStorage 并迁移）。
 * 损坏、字段不合法或存储不可用时返回 null。
 */
export function readResumeSession(storage?: ResumeStorageLike | null): ResumeSession | null {
  const target = resolveResumeStorage(storage);
  if (target !== null) {
    let raw: string | null = null;
    try {
      raw = target.getItem(RESUME_STORAGE_KEY);
    } catch {
      raw = null;
    }
    const parsed = parseResume(raw);
    if (parsed !== null) return parsed;
  }
  if (storage !== undefined) return null;

  const legacy = resolveBrowserStorage('sessionStorage');
  if (legacy === null) return null;
  let legacyRaw: string | null = null;
  try {
    legacyRaw = legacy.getItem(RESUME_STORAGE_KEY);
  } catch {
    return null;
  }
  const parsedLegacy = parseResume(legacyRaw);
  if (parsedLegacy === null) return null;
  if (target !== null) {
    try {
      target.setItem(
        RESUME_STORAGE_KEY,
        JSON.stringify({
          roomCode: parsedLegacy.roomCode,
          reconnectToken: parsedLegacy.reconnectToken,
        }),
      );
      removeFromStorage(legacy);
    } catch {
      // 迁移失败时保留旧记录，下次仍可读取
    }
  }
  return parsedLegacy;
}

/** 保存重连记录；存储不可用或写入失败时静默降级。 */
export function saveResumeSession(
  session: ResumeSession,
  storage?: ResumeStorageLike | null,
): void {
  const target = resolveResumeStorage(storage);
  if (target === null) return;
  const roomCode = normalizeRoomCode(session.roomCode);
  if (!isValidRoomCode(roomCode) || session.reconnectToken.length === 0) return;
  try {
    target.setItem(
      RESUME_STORAGE_KEY,
      JSON.stringify({ roomCode, reconnectToken: session.reconnectToken }),
    );
  } catch {
    // 存储不可用时仅当前页面内存可重连，不阻塞游戏
  }
}

export function clearResumeSession(storage?: ResumeStorageLike | null): void {
  if (storage === undefined) {
    removeFromStorage(resolveResumeStorage(undefined));
    removeFromStorage(resolveBrowserStorage('sessionStorage'));
    return;
  }
  removeFromStorage(resolveResumeStorage(storage));
}
