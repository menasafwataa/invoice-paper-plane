import type { QueryClient } from "@tanstack/react-query";

/**
 * Offline read cache. The lists the app shows (products, invoices, parties, payments,
 * expenses, settings) are mirrored to localStorage per signed-in user, so the app
 * opens with its data even with no connection. Writes are not cached here; they go
 * through the offline queue.
 */

const VERSION = "ocache-v1";
const LAST_KEY = `${VERSION}:last`;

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
export type OfflineSnapshot = Partial<Record<OfflineKey, OfflineEntry>>;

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

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function lastUser(): string | null {
  try {
    return store()?.getItem(LAST_KEY) ?? null;
  } catch {
    return null;
  }
}

function read(userId: string | null): OfflineSnapshot {
  const s = store();
  if (!s || !userId) return {};
  return parseSnapshot(s.getItem(userKey(userId)));
}

/** Copies the saved snapshot into the query cache so screens have data before/without a fetch. */
export function hydrateOfflineCache(qc: QueryClient, userId: string): void {
  const snap = read(userId);
  for (const key of OFFLINE_KEYS) {
    const entry = snap[key];
    if (entry) qc.setQueryData([key], entry.data);
  }
}

/** Reads one mirrored entry. Defaults to the last signed-in user (the fetch fallback path). */
export function readOfflineEntry<T = unknown>(key: OfflineKey, userId: string | null = lastUser()): T | undefined {
  return read(userId)[key]?.data as T | undefined;
}

/** Mirrors tracked query results to localStorage as they change (debounced). Returns unsubscribe. */
export function persistOfflineCache(qc: QueryClient, userId: string): () => void {
  const s = store();
  if (!s || !userId) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const snap: OfflineSnapshot = {};
    for (const key of OFFLINE_KEYS) {
      const q = qc.getQueryCache().find({ queryKey: [key], exact: true });
      if (q?.state.status === "success" && q.state.data !== undefined) {
        snap[key] = { data: q.state.data, savedAt: Date.now() };
      }
    }
    try {
      s.setItem(userKey(userId), serializeSnapshot(snap));
      s.setItem(LAST_KEY, userId);
    } catch {
      /* storage full or blocked: the mirror just stays stale */
    }
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 400);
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
    const cached = readOfflineEntry<T>(key);
    if (cached !== undefined) return cached;
    if (empty !== undefined) return empty;
  }
  try {
    return await fn();
  } catch (e) {
    if (isOfflineNow()) {
      const cached = readOfflineEntry<T>(key);
      if (cached !== undefined) return cached;
      if (empty !== undefined) return empty;
    }
    throw e;
  }
}
