import { isValidRoomCode, normalizeRoomCode } from '@mahjong/room';

/** 从查询串读取并规范化房间码；非法/缺失返回 null。 */
export function readRoomCodeFromSearch(search: string): string | null {
  const raw = new URLSearchParams(search).get('room');
  if (raw === null) return null;
  const normalized = normalizeRoomCode(raw);
  return isValidRoomCode(normalized) ? normalized : null;
}

export function readInitialRoomCode(): string | null {
  if (typeof window === 'undefined') return null;
  return readRoomCodeFromSearch(window.location.search);
}

export function buildShareLink(code: string, origin?: string): string {
  const base =
    origin ?? (typeof window === 'undefined' ? 'http://127.0.0.1:5173' : window.location.origin);
  return `${base}/?room=${encodeURIComponent(code)}`;
}

/** 更新地址栏 `?room=CODE`（不刷新页面）；code 为 null 时清除。 */
export function updateRoomCodeQuery(code: string | null): void {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (code === null) {
    url.searchParams.delete('room');
  } else {
    url.searchParams.set('room', code);
  }
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}
