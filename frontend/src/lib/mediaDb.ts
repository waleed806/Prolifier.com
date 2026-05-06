const DB_NAME = "prolifier_media_v1";
const DB_VERSION = 1;
const STORE = "blobs";

let _db: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (_db) return _db;
  _db = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE, { keyPath: "fileId" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      _db = null;
      reject(req.error);
    };
  });
  return _db;
}

export async function dbGet(fileId: string): Promise<Blob | null> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(fileId);
      req.onsuccess = () => resolve((req.result as any)?.blob ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function dbSet(fileId: string, blob: Blob): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const req = tx.objectStore(STORE).put({ fileId, blob });
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // IDB unavailable (private browsing, quota exceeded) — silently ignore
  }
}

export async function dbClear(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const req = tx.objectStore(STORE).clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {}
}

/** Clear only entries whose blob MIME type starts with `mimePrefix`. Returns cleared fileIds. */
export async function dbClearByType(mimePrefix: string): Promise<string[]> {
  try {
    const db = await openDb();
    const all: Array<{ fileId: string; blob: Blob }> = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    const toDelete = all.filter(e => e.blob.type.startsWith(mimePrefix)).map(e => e.fileId);
    if (toDelete.length === 0) return [];

    const db2 = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db2.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      let done = 0;
      for (const fileId of toDelete) {
        const req = store.delete(fileId);
        req.onsuccess = () => { if (++done === toDelete.length) resolve(); };
        req.onerror = () => reject(req.error);
      }
    });

    return toDelete;
  } catch {
    return [];
  }
}

export interface StorageStats {
  total: number;       // bytes
  images: number;      // bytes
  videos: number;      // bytes
  count: number;       // total entries
  imageCount: number;  // number of image entries
  videoCount: number;  // number of video entries
}

export async function dbGetStorageStats(): Promise<StorageStats> {
  try {
    const db = await openDb();
    const all: Array<{ fileId: string; blob: Blob }> = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    let total = 0, images = 0, videos = 0, imageCount = 0, videoCount = 0;
    for (const e of all) {
      const size = e.blob.size;
      total += size;
      if (e.blob.type.startsWith("image/")) { images += size; imageCount++; }
      else if (e.blob.type.startsWith("video/")) { videos += size; videoCount++; }
    }
    return { total, images, videos, count: all.length, imageCount, videoCount };
  } catch {
    return { total: 0, images: 0, videos: 0, count: 0, imageCount: 0, videoCount: 0 };
  }
}
