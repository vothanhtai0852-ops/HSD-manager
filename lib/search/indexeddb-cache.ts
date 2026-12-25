"use client";

import { SEARCH_CONFIG, type SearchCatalogItem } from "./types";

export type StoredIndexMeta = {
  key: "catalog";
  savedAt: number;
  totalCount: number;
  version: string | null;
  lastCursorId: string | null;
  complete: boolean;
  loadedCount: number;
};

let dbPromise: Promise<IDBDatabase> | null = null;

function isIndexedDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof window.indexedDB !== "undefined";
}

function openDb(): Promise<IDBDatabase> {
  if (!isIndexedDbAvailable()) {
    return Promise.reject(new Error("IndexedDB không khả dụng."));
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(
      SEARCH_CONFIG.IDB_NAME,
      SEARCH_CONFIG.IDB_VERSION
    );

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SEARCH_CONFIG.IDB_STORE_ITEMS)) {
        db.createObjectStore(SEARCH_CONFIG.IDB_STORE_ITEMS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(SEARCH_CONFIG.IDB_STORE_META)) {
        db.createObjectStore(SEARCH_CONFIG.IDB_STORE_META, { keyPath: "key" });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error("Không thể mở IndexedDB."));
    };
  });

  return dbPromise;
}

export async function readIndexMeta(): Promise<StoredIndexMeta | null> {
  try {
    const db = await openDb();
    return await new Promise<StoredIndexMeta | null>((resolve, reject) => {
      const tx = db.transaction(SEARCH_CONFIG.IDB_STORE_META, "readonly");
      const store = tx.objectStore(SEARCH_CONFIG.IDB_STORE_META);
      const req = store.get("catalog");
      req.onsuccess = () => resolve((req.result as StoredIndexMeta | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function writeIndexMeta(meta: StoredIndexMeta): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SEARCH_CONFIG.IDB_STORE_META, "readwrite");
      const store = tx.objectStore(SEARCH_CONFIG.IDB_STORE_META);
      store.put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal: cache degrades gracefully to server fallback
  }
}

export async function putCatalogBatch(items: SearchCatalogItem[]): Promise<void> {
  if (items.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SEARCH_CONFIG.IDB_STORE_ITEMS, "readwrite");
      const store = tx.objectStore(SEARCH_CONFIG.IDB_STORE_ITEMS);
      for (let i = 0; i < items.length; i += 1) {
        store.put(items[i]);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal: in-memory MiniSearch still works
  }
}

export async function readAllCatalogItemsInBatches(
  batchSize: number,
  onBatch: (items: SearchCatalogItem[]) => Promise<void> | void,
  shouldAbort?: () => boolean
): Promise<number> {
  try {
    const db = await openDb();
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(SEARCH_CONFIG.IDB_STORE_ITEMS, "readonly");
      const store = tx.objectStore(SEARCH_CONFIG.IDB_STORE_ITEMS);
      const request = store.openCursor();
      let buffer: SearchCatalogItem[] = [];
      let total = 0;

      request.onsuccess = () => {
        if (shouldAbort?.()) {
          resolve(total);
          return;
        }
        const cursor = request.result;
        if (cursor) {
          buffer.push(cursor.value as SearchCatalogItem);
          total += 1;
          if (buffer.length >= batchSize) {
            const chunk = buffer;
            buffer = [];
            Promise.resolve(onBatch(chunk))
              .then(() => cursor.continue())
              .catch(() => cursor.continue());
          } else {
            cursor.continue();
          }
        } else if (buffer.length > 0) {
          Promise.resolve(onBatch(buffer))
            .then(() => resolve(total))
            .catch(() => resolve(total));
        } else {
          resolve(total);
        }
      };

      request.onerror = () => reject(request.error);
    });
  } catch {
    return 0;
  }
}

export async function clearCatalogCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [SEARCH_CONFIG.IDB_STORE_ITEMS, SEARCH_CONFIG.IDB_STORE_META],
        "readwrite"
      );
      tx.objectStore(SEARCH_CONFIG.IDB_STORE_ITEMS).clear();
      tx.objectStore(SEARCH_CONFIG.IDB_STORE_META).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal
  }
}
