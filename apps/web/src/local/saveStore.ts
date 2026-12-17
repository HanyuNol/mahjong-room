import { LOCAL_SAVE_DB_NAME, LOCAL_SAVE_KEY, LOCAL_SAVE_STORE_NAME } from './save';
import type { LocalSaveRecord, LocalSaveStore } from './types';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用'));
      return;
    }
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(LOCAL_SAVE_DB_NAME, 1);
    } catch (error) {
      reject(error instanceof Error ? error : new Error('无法打开本地存档数据库'));
      return;
    }
    let settled = false;
    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      reject(error instanceof Error ? error : new Error('无法打开本地存档数据库'));
    };
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(LOCAL_SAVE_STORE_NAME)) {
        db.createObjectStore(LOCAL_SAVE_STORE_NAME);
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
    request.onerror = () => fail(request.error ?? new Error('无法打开本地存档数据库'));
    request.onblocked = () => fail(new Error('本地存档数据库被占用'));
  });
}

function createIndexedDbSaveStore(): LocalSaveStore {
  let dbPromise: Promise<IDBDatabase> | null = null;

  function getDatabase(): Promise<IDBDatabase> {
    if (dbPromise === null) {
      dbPromise = openDatabase()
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

  return {
    async load(): Promise<unknown> {
      const db = await getDatabase();
      return new Promise<unknown>((resolve, reject) => {
        const transaction = db.transaction(LOCAL_SAVE_STORE_NAME, 'readonly');
        const request = transaction.objectStore(LOCAL_SAVE_STORE_NAME).get(LOCAL_SAVE_KEY);
        request.onsuccess = () => {
          resolve(request.result ?? null);
        };
        request.onerror = () => {
          reject(request.error ?? new Error('读取本地存档失败'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('读取本地存档事务中止'));
        };
      });
    },

    async save(record: LocalSaveRecord): Promise<void> {
      const db = await getDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(LOCAL_SAVE_STORE_NAME, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
          reject(transaction.error ?? new Error('保存本地存档失败'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('保存本地存档事务中止'));
        };
        transaction.objectStore(LOCAL_SAVE_STORE_NAME).put(record, LOCAL_SAVE_KEY);
      });
    },

    async clear(): Promise<void> {
      const db = await getDatabase();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(LOCAL_SAVE_STORE_NAME, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => {
          reject(transaction.error ?? new Error('清理本地存档失败'));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error('清理本地存档事务中止'));
        };
        transaction.objectStore(LOCAL_SAVE_STORE_NAME).delete(LOCAL_SAVE_KEY);
      });
    },
  };
}

/** 解析存档存储：undefined 使用浏览器 IndexedDB（不可用则 null）；null 明确禁用。 */
export function resolveSaveStore(saveStore?: LocalSaveStore | null): LocalSaveStore | null {
  if (saveStore === null) return null;
  if (saveStore !== undefined) return saveStore;
  try {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return null;
    return createIndexedDbSaveStore();
  } catch {
    return null;
  }
}

export { createIndexedDbSaveStore };
