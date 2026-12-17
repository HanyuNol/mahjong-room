import type { Page } from '@playwright/test';

export async function readLocalReplays(page: Page): Promise<unknown[]> {
  return page.evaluate(
    ({ dbName, storeName }) =>
      new Promise<unknown[]>((resolve) => {
        if (typeof indexedDB === 'undefined') {
          resolve([]);
          return;
        }
        let request: IDBOpenDBRequest;
        try {
          request = indexedDB.open(dbName, 1);
        } catch {
          resolve([]);
          return;
        }
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName, { keyPath: 'id' });
          }
        };
        request.onerror = () => resolve([]);
        request.onsuccess = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve([]);
            return;
          }
          const transaction = db.transaction(storeName, 'readonly');
          const getAll = transaction.objectStore(storeName).getAll();
          getAll.onsuccess = () => {
            const result = Array.isArray(getAll.result) ? (getAll.result as unknown[]) : [];
            db.close();
            resolve(result);
          };
          getAll.onerror = () => {
            db.close();
            resolve([]);
          };
        };
      }),
    { dbName: 'mahjong-replays', storeName: 'replays' },
  );
}

export async function waitForLocalReplays(
  page: Page,
  expectedCount: number,
  timeoutMs = 5000,
): Promise<unknown[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const replays = await readLocalReplays(page);
    if (replays.length === expectedCount) return replays;
    await page.waitForTimeout(20);
  }
  throw new Error(`等待本地回放数量为 ${expectedCount} 超时`);
}
