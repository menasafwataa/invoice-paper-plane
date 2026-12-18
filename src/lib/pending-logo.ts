/**
 * A company logo picked with no connection.
 *
 * The picture is a File (a few hundred kilobytes at most), so it cannot wait in localStorage with
 * the queued writes. It waits in IndexedDB under the user's id, and the queued write carries only
 * that id. When the connection returns, the picture is uploaded and the company is pointed at it, so
 * a shop with no signal can still set its logo and the print keeps what it had until the upload
 * lands.
 */

const DB_NAME = "mandoob-logo";
const STORE = "files";
const VERSION = 1;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * الصورة المنتظرة **لكل شركة**: كانت بمفتاح المستخدم بس، فصورة اختارها في شركة «أ» أوفلاين
 * واترفعت بعد التبديل لـ«ب» كانت تتحفظ على شعار «ب» (١٨ ديسمبر ٢٠٢٦).
 */
const storeKey = (userId: string, companyId?: string | null) => (companyId ? `${userId}:${companyId}` : userId);

export async function putPendingLogo(userId: string, file: File, companyId?: string | null): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(file, storeKey(userId, companyId));
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getPendingLogo(userId: string, companyId?: string | null): Promise<File | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<File | null>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(storeKey(userId, companyId));
      req.onsuccess = () => resolve((req.result as File | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function dropPendingLogo(userId: string, companyId?: string | null): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(storeKey(userId, companyId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
