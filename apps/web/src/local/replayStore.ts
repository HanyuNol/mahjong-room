import { LOCAL_REPLAY_DB_NAME, LOCAL_REPLAY_STORE_NAME, MAX_LOCAL_REPLAYS } from './constants';
import type { LocalReplayRecord, ReplayStore } from './types';

function openReplayDatabase(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(LOCAL_REPLAY_DB_NAME, 1);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('无法打开回放数据库'));
      return;
    }
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error('无法打开回放数据库'));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_REPLAY_STORE_NAME)) {
        db.createObjectStore(LOCAL_REPLAY_STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      if (settled) {
        request.result.close();
        return;
      }
      settled = true;
      resolve(request.result);
    };
    request.onerror = () => fail(request.error ?? new Error('无法打开回放数据库'));
    request.onblocked = () => fail(new Error('回放数据库被占用'));
  });
}

function createIndexedDbReplayStore(): ReplayStore {
  let dbPromise: Promise<IDBDatabase> | null = null;

  function getDatabase(): Promise<IDBDatabase> {
    if (dbPromise === null) {
      dbPromise = openReplayDatabase()
        .then((db) => {
          db.onversionchange = () => {
            db.close();
            dbPromise = null;
          };
          return db;
        })
        .catch((error: unknown) => {
          dbPromise = null;
          throw error;
        });
    }
    return dbPromise;
  }

  async function readAll(): Promise<unknown[]> {
    const db = await getDatabase();
    return new Promise<unknown[]>((resolve, reject) => {
      const transaction = db.transaction(LOCAL_REPLAY_STORE_NAME, 'readonly');
      const request = transaction.objectStore(LOCAL_REPLAY_STORE_NAME).getAll();
      request.onsuccess = () => {
        resolve(Array.isArray(request.result) ? (request.result as unknown[]) : []);
      };
      request.onerror = () => {
        reject(request.error ?? new Error('读取回放列表失败'));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('读取回放列表事务中止'));
      };
    });
  }

  async function deleteIds(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const db = await getDatabase();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(LOCAL_REPLAY_STORE_NAME, 'readwrite');
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('清理回放失败'));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('清理回放事务中止'));
      };
      const store = transaction.objectStore(LOCAL_REPLAY_STORE_NAME);
      for (const id of ids) store.delete(id);
    });
  }

  const store: ReplayStore = {
    async list(): Promise<unknown[]> {
      return readAll();
    },

    async load(id: string): Promise<unknown> {
      const db = await getDatabase();
      return new Promise<unknown>((resolve, reject) => {
        const transaction = db.transaction(LOCAL_REPLAY_STORE_NAME, 'readonly');
        const request = transaction.objectStore(LOCAL_REPLAY_STORE_NAME).get(id);
        request.onsuccess = () => resolve(request.result ?? null);
        request.onerror = () => {
          reject(request.error ?? new Error('读取回放失败'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('读取回放事务中止'));
        };
      });
    },

    async save(record: LocalReplayRecord): Promise<void> {
      const db = await getDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(LOCAL_REPLAY_STORE_NAME, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
          reject(transaction.error ?? new Error('保存回放失败'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('保存回放事务中止'));
        };
        transaction.objectStore(LOCAL_REPLAY_STORE_NAME).put(record);
      });

      // 最多保留最近 50 条：按 playedAt 新到旧淘汰最旧记录。
      const rawAll = await readAll();
      const entries = rawAll
        .filter(
          (item): item is { id: string; playedAt: string } =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { id?: unknown }).id === 'string' &&
            typeof (item as { playedAt?: unknown }).playedAt === 'string',
        )
        .sort((first, second) => second.playedAt.localeCompare(first.playedAt));
      const excess = entries.slice(MAX_LOCAL_REPLAYS).map((entry) => entry.id);
      await deleteIds(excess);
    },

    async clear(): Promise<void> {
      const db = await getDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(LOCAL_REPLAY_STORE_NAME, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
          reject(transaction.error ?? new Error('清空回放失败'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('清空回放事务中止'));
        };
        transaction.objectStore(LOCAL_REPLAY_STORE_NAME).clear();
      });
    },
  };
  return store;
}

/** 解析回放存储：undefined 使用浏览器 IndexedDB（不可用则 null）；null 明确禁用。 */
export function resolveReplayStore(replayStore?: ReplayStore | null): ReplayStore | null {
  if (replayStore === null) return null;
  if (replayStore !== undefined) return replayStore;
  try {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return null;
    return createIndexedDbReplayStore();
  } catch {
    return null;
  }
}

export { createIndexedDbReplayStore };
