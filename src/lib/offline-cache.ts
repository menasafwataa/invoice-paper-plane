import type { QueryClient } from "@tanstack/react-query";
import type { Invoice } from "./types";

/**
 * Offline read cache. The lists the app shows (products, invoices, parties, payments,
 * expenses, settings) are mirrored to the device per signed-in user, so the app opens
 * with its data even with no connection. Writes are not cached here; they go through
 * the offline queue.
 *
 * Storage: IndexedDB (no ~5MB limit, so a big dataset fits), with a localStorage
 * fallback for browsers without it. Invoice LINES are not mirrored with the list
 * (67k rows would be far too big); each invoice's lines are cached when its page is
 * opened, and the list keeps the invoice headers only.
 */

const VERSION = "ocache-v1";
const LAST_KEY = `${VERSION}:last`;
const DB_NAME = "mandoob-offline";
const DB_STORE = "snapshots";

/** Query keys mirrored offline; each matches the query key used in data.ts. */
export const OFFLINE_KEYS = [
  "products", "customers", "suppliers", "invoices", "payments", "expenses", "settings",
  "team", "notifications", "warehouses", "product_stock", "stock_transfers", "quotations", "visits", "promotions", "advances", "targets",
] as const;
export type OfflineKey = (typeof OFFLINE_KEYS)[number];

export interface OfflineEntry {
  data: unknown;
  savedAt: number;
}
/** Keyed by list name, plus `invoice:<id>` for the lines of invoices that were opened. */
export type OfflineSnapshot = Partial<Record<string, OfflineEntry>>;

const userKey = (userId: string) => `${VERSION}:u:${userId}`;

export function parseSnapshot(text: string | null): OfflineSnapshot {
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? (v as OfflineSnapshot) : {};
  } catch {
    return {};
  }
}

export function serializeSnapshot(snap: OfflineSnapshot): string {
  return JSON.stringify(snap);
}

/* ---- storage: IndexedDB first, localStorage as the fallback ---- */

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function localStore(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

async function readRaw(userId: string): Promise<string | null> {
  const db = await openDb();
  if (db) {
    const text = await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).get(userKey(userId));
        req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (text !== null) return text;
  }
  return localStore()?.getItem(userKey(userId)) ?? null;
}

async function writeRaw(userId: string, text: string): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(text, userKey(userId));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  try {
    localStore()?.setItem(userKey(userId), text);
  } catch {
    /* storage full or blocked: the mirror just stays stale */
  }
}

async function lastUser(): Promise<string | null> {
  const db = await openDb();
  if (db) {
    const v = await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).get(LAST_KEY);
        req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (v) return v;
  }
  try {
    return localStore()?.getItem(LAST_KEY) ?? null;
  } catch {
    return null;
  }
}

async function setLastUser(userId: string): Promise<void> {
  const db = await openDb();
  if (db) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(userId, LAST_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  try {
    localStore()?.setItem(LAST_KEY, userId);
  } catch {
    /* ignore */
  }
}

async function read(userId: string | null): Promise<OfflineSnapshot> {
  if (!userId) return {};
  return parseSnapshot(await readRaw(userId));
}

/* ---- public API ---- */

/** Copies the saved snapshot into the query cache so screens have data before/without a fetch. */
export async function hydrateOfflineCache(qc: QueryClient, userId: string): Promise<void> {
  const snap = await read(userId);
  for (const key of OFFLINE_KEYS) {
    const entry = snap[key];
    if (entry) qc.setQueryData([key], entry.data);
  }
}

/** Reads one mirrored entry. Defaults to the last signed-in user (the fetch fallback path). */
export async function readOfflineEntry<T = unknown>(key: string, userId: string | null = null): Promise<T | undefined> {
  const uid = userId ?? (await lastUser());
  return (await read(uid))[key]?.data as T | undefined;
}

/** Invoice list without its lines (the lines are cached per invoice when opened). */
function slimInvoices(rows: Invoice[]): Invoice[] {
  return rows.map((inv) => ({ ...inv, invoice_items: undefined }) as unknown as Invoice);
}

/** Mirrors tracked query results to the device as they change (debounced). Returns unsubscribe. */
export function persistOfflineCache(qc: QueryClient, userId: string): () => void {
  if (!userId) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const snap: OfflineSnapshot = {};
    for (const key of OFFLINE_KEYS) {
      const q = qc.getQueryCache().find({ queryKey: [key], exact: true });
      if (q?.state.status === "success" && q.state.data !== undefined) {
        const data = key === "invoices" && Array.isArray(q.state.data) ? slimInvoices(q.state.data as Invoice[]) : q.state.data;
        snap[key] = { data, savedAt: Date.now() };
      }
    }
    // Lines of invoices that were opened (their detail query is ["invoice", id]).
    for (const q of qc.getQueryCache().getAll()) {
      const k = q.queryKey;
      if (Array.isArray(k) && k.length === 2 && k[0] === "invoice" && typeof k[1] === "string" && q.state.status === "success" && q.state.data) {
        snap[`invoice:${k[1]}`] = { data: q.state.data, savedAt: Date.now() };
      }
    }
    void writeRaw(userId, serializeSnapshot(snap)).then(() => setLastUser(userId));
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 600);
  };
  const unsub = qc.getQueryCache().subscribe(() => schedule());
  schedule();
  return () => {
    unsub();
    if (timer) clearTimeout(timer);
  };
}

export function isOfflineNow(): boolean {
  return typeof navigator !== "undefined" && !navigator.onLine;
}

/** Runs fn; when it fails while offline, falls back to the mirrored value for key. */
export async function withOfflineFallback<T>(key: OfflineKey, fn: () => Promise<T>, empty?: T): Promise<T> {
  if (isOfflineNow()) {
    // Offline: do not wait on a request that cannot finish. Use the saved copy, else the empty value.
    const cached = await readOfflineEntry<T>(key);
    if (cached !== undefined) return cached;
    if (empty !== undefined) return empty;
  }
  try {
    return await fn();
  } catch (e) {
    if (isOfflineNow()) {
      const cached = await readOfflineEntry<T>(key);
      if (cached !== undefined) return cached;
      if (empty !== undefined) return empty;
    }
    throw e;
  }
}
