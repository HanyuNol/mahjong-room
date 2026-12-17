import type { LocalStorageLike } from '../local';

export const SOUND_STORAGE_KEY = 'mahjong.settings.sound';
export const ONBOARDING_STORAGE_KEY = 'mahjong.onboarding.dismissed';

export type UiStorageLike = LocalStorageLike;

export function resolveUiStorage(storage?: UiStorageLike | null): UiStorageLike | null {
  if (storage === null) return null;
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readStorageFlagOff(storage: UiStorageLike | null, key: string): boolean {
  if (storage === null) return false;
  try {
    return storage.getItem(key) === 'off';
  } catch {
    return false;
  }
}

export function writeStorageValue(storage: UiStorageLike | null, key: string, value: string): void {
  if (storage === null) return;
  try {
    storage.setItem(key, value);
  } catch {
    // 隐私模式或配额不足时忽略，仅本次会话生效
  }
}

export function isOnboardingDismissed(storage?: UiStorageLike | null): boolean {
  const target = resolveUiStorage(storage);
  if (target === null) return false;
  try {
    return target.getItem(ONBOARDING_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function dismissOnboarding(storage?: UiStorageLike | null): void {
  writeStorageValue(resolveUiStorage(storage), ONBOARDING_STORAGE_KEY, '1');
}
