/**
 * A receipt photo taken with no connection.
 *
 * The photo is a File (a few megabytes), so it cannot wait in localStorage with the queued
 * writes. It waits in IndexedDB under its own key, and the queued expense carries only that key.
 * When the connection returns, the photo is uploaded first and the expense goes in with its
 * path, so a rep in a shop with no signal never loses the picture or the expense.
 */

const DB_NAME = "mandoob-receipts";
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

export const newReceiptKey = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `R-${Date.now().toString(36)}`;

export async function putPendingReceipt(key: string, file: File): Promise<boolean> {
  const db = await openDb();
  if (!db) return false;
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(file, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function getPendingReceipt(key: string): Promise<File | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise<File | null>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get(key);
      req.onsuccess = () => {
        const v = req.result;
        if (!v) return resolve(null);
        // A Blob that came back without a name is still a photo: give it one so the upload works.
        resolve(v instanceof File ? v : new File([v as Blob], `${key}.jpg`, { type: (v as Blob).type || "image/jpeg" }));
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function dropPendingReceipt(key: string): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
