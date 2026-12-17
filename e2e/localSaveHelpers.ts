import type { Page } from '@playwright/test';

export interface LocalSaveSnapshot {
  saveVersion: number;
  savedAt: string;
  decisionCounter: number;
  recordedRounds: number[];
  room: {
    code: string;
    status: string;
    round: number;
    nextDealerSeat: number;
    hostSeat: number | null;
    ruleConfig?: { minFan: number; allowMultipleWinners: boolean; allowRobbingKong: boolean };
    seats: Array<{ kind: string; name?: string; difficulty?: string; playerId?: string }>;
    game: {
      dealerSeat: number;
      currentSeat: number;
      phase: string;
      wall: unknown[];
      hands: string[][];
      drawnTiles: Array<string | null>;
      discards: Array<{ tile: string; seat: number }>;
    } | null;
  };
}

export async function readLocalSave(page: Page): Promise<LocalSaveSnapshot | null> {
  return page.evaluate(
    ({ dbName, storeName, key }) =>
      new Promise<unknown>((resolve) => {
        if (typeof indexedDB === 'undefined') {
          resolve(null);
          return;
        }
        let request: IDBOpenDBRequest;
        try {
          request = indexedDB.open(dbName, 1);
        } catch {
          resolve(null);
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName);
          }
        };
        request.onerror = () => resolve(null);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve(null);
            return;
          }
          const transaction = db.transaction(storeName, 'readonly');
          const get = transaction.objectStore(storeName).get(key);
          get.onsuccess = () => {
            const result = get.result ?? null;
            db.close();
            resolve(result);
          };
          get.onerror = () => {
            db.close();
            resolve(null);
          };
        };
      }),
    { dbName: 'mahjong-local', storeName: 'saves', key: 'current' },
  ) as Promise<LocalSaveSnapshot | null>;
}

export async function waitForLocalSave(
  page: Page,
  predicate: (save: LocalSaveSnapshot) => boolean,
  timeoutMs = 5000,
  message = '等待本地存档超时',
): Promise<LocalSaveSnapshot> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const save = await readLocalSave(page);
    if (save !== null && predicate(save)) return save;
    await page.waitForTimeout(20);
  }
  throw new Error(message);
}
