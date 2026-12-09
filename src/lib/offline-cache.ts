import type { QueryClient } from "@tanstack/react-query";
import type { Invoice } from "./types";
import { NeedsConnectionError, NETWORK_WAIT_MS, withDeadlineAbort } from "./offline-errors";
import { storedUserId } from "./auth-session";
import { cacheScope } from "./scope";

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

const VERSION = "ocache-v2";
const LAST_KEY = `${VERSION}:last`;
const DB_NAME = "mandoob-offline";
const DB_STORE = "snapshots";

/** Query keys mirrored offline; each matches the query key used in data.ts. */
/** Deadline for the server figures (balances, home totals, aging): small answers, slow link. */
export const FIGURE_WAIT_MS = 15_000;

export const OFFLINE_KEYS = [
  "orders",
  "wanted",
  "products",
  "customers",
  "suppliers",
  "invoices",
  "invoices_recent",
  "invoices_page",
  "home_summary",
  "party_balances",
  "party_aging",
  "member_cash",
  "payments",
  "cheques",
  "price_lists",
  "price_list_prices",
  "expenses",
  "settings",
  "team",
  "notifications",
  "warehouses",
  "product_stock",
  "stock_transfers",
  "quotations",
  "visits",
  "promotions",
  "advances",
  "targets",
  "activity",
] as const;
export type OfflineKey = (typeof OFFLINE_KEYS)[number];

export interface OfflineEntry {
  data: unknown;
  savedAt: number;
  /**
   * The query key the data belongs to, for a list keyed with a parameter (the newest invoices are
   * `["invoices_page", 300]`). Without it the copy is saved under a name no screen ever asks for,
   * which is why the invoice list came back empty offline even after it had been used online.
   */
  queryKey?: string[];
}
/** Keyed by list name, plus `invoice:<id>` for the lines of invoices that were opened. */
export type OfflineSnapshot = Partial<Record<string, OfflineEntry>>;

// Keyed by company as well: switching company must never paint the previous company's lists.
const userKey = (userId: string) => `${VERSION}:u:${userId}:${cacheScope(userId)}`;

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

async function readRawKey(key: string): Promise<string | null> {
  const db = await openDb();
  if (db) {
    const text = await new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).get(key);
        req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    if (text !== null) return text;
  }
  return localStore()?.getItem(key) ?? null;
}

async function writeRawKey(key: string, text: string): Promise<void> {
  const db = await openDb();
  if (db) {
    const ok = await new Promise<boolean>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put(text, key);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
        tx.onabort = () => resolve(false);
      } catch {
        resolve(false);
      }
    });
    if (ok) return;
    // The write failed (quota, blocked storage, a transaction killed by the browser). Say so
    // instead of silently freezing the mirror, and try the smaller localStorage copy so the
    // next start still gets a recent snapshot. The stale IndexedDB copy is dropped first,
    // because reads prefer it and it would shadow the newer one.
    let stored = false;
    try {
      const ls = localStore();
      if (ls) {
        ls.setItem(key, text);
        stored = true;
      }
    } catch {
      stored = false;
    }
    console.warn(
      stored
        ? "offline mirror: IndexedDB write failed, kept the snapshot in localStorage"
        : "offline mirror: IndexedDB and localStorage writes both failed, the mirror stays as it was",
    );
    if (!stored) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
    return;
  }
  try {
    localStore()?.setItem(key, text);
  } catch {
    /* storage full or blocked: the mirror just stays stale */
  }
}

/**
 * The copy used to be kept per user only. After the update the per-company key is empty, which would
 * leave a phone with no signal showing nothing. The first time the company is known, the old copy is
 * adopted once (marked, so a second company never gets it).
 */
async function readRaw(userId: string): Promise<string | null> {
  const text = await readRawKey(userKey(userId));
  if (text !== null || cacheScope(userId) === "none") return text;
  const marker = `${VERSION}:adopted:${userId}`;
  try {
    if (localStore()?.getItem(marker)) return text;
    const old = await readRawKey(`${VERSION}:u:${userId}`);
    localStore()?.setItem(marker, "1");
    if (old === null) return text;
    await writeRawKey(userKey(userId), old);
    return old;
  } catch {
    return text;
  }
}
const writeRaw = (userId: string, text: string) => writeRawKey(userKey(userId), text);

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

/** Storage keys of the mirror. Exported for tests and for wiping the mirror on sign-out. */
export const offlineStorageKey = (userId: string) => userKey(userId);
export const offlineLastUserStorageKey = () => LAST_KEY;

/** The snapshot this session last read or wrote, so a flush can merge instead of rebuilding it. */
let mirrorCache: { userId: string; snap: OfflineSnapshot } | null = null;

async function currentSnapshot(userId: string): Promise<OfflineSnapshot> {
  if (mirrorCache && mirrorCache.userId === userId) return { ...mirrorCache.snap };
  const snap = await read(userId);
  mirrorCache = { userId, snap };
  return { ...snap };
}

/**
 * Copies the saved snapshot into the query cache so screens have data before/without a fetch.
 *
 * The saved time travels with the data: `updatedAt` makes the hydrated copy count as old, so
 * react-query refetches it on mount instead of trusting it. Stamping it as fresh (the default)
 * is what let a snapshot from before a batch of invoices — or from the middle of the old-app
 * import — keep being shown on every start, with the newest rows missing.
 */
/* ---- the data epoch a saved copy was written under ---- */

const EPOCH_KEY = (userId: string) => `${VERSION}:epoch:${userId}`;

/** Storage key of the epoch stamp. Exported for tests. */
export const offlineEpochStorageKey = (userId: string) => EPOCH_KEY(userId);

export function storedDataEpoch(userId: string): string | null {
  try {
    return localStorage.getItem(EPOCH_KEY(userId));
  } catch {
    return null;
  }
}

/**
 * Records the epoch this device's copy is on.
 *
 * Written with the epoch that was actually read this start, passed in, never with a value kept in a
 * module: a stamp that is only written when some other code happened to set that value is a stamp
 * that is never written at all, and then nothing can ever disagree with it.
 */
function stampEpoch(userId: string, epoch: string | null): void {
  if (!epoch) return;
  try {
    localStorage.setItem(EPOCH_KEY(userId), epoch);
  } catch {
    // Storage full or disabled: the copy simply cannot be checked next start.
  }
}

/**
 * True when the copy on this device was written against data the company no longer has.
 *
 * The import from the old program replaced every figure, and "delete my data" wiped them. A copy
 * from before either one is not old data - it is data about a different company, and showing it is
 * how a zero balance came back as a credit of 39,765.
 */
export function copyIsFromAnotherEpoch(userId: string, epoch: string | null): boolean {
  // No epoch read this start (no connection): there is nothing to compare against, so the copy is
  // kept and shown as a copy, exactly as before.
  if (!epoch) return false;
  // A copy with NO stamp is not a copy from "the same epoch". It was written before this device ever
  // recorded an epoch - which means under data the company has since replaced. Reading absent as
  // "unknown, so keep it" is what let the pre-import copy survive the one start that could have
  // thrown it away, and then get stamped with the new epoch and live on as current.
  return storedDataEpoch(userId) !== epoch;
}


export async function hydrateOfflineCache(
  qc: QueryClient,
  userId: string,
  /** The server's epoch, when it could be read this start. */
  epoch: string | null = null,
): Promise<void> {
  if (copyIsFromAnotherEpoch(userId, epoch)) {
    clearOfflineMirror(userId);
    // The device is on the current epoch from now on. Without this the old stamp stays behind and
    // the copy this session writes from the server is thrown away on the next start - and the one
    // after that - so a device that discards once keeps discarding good data every time it opens.
    stampEpoch(userId, epoch);
    return;
  }
  await hydrateSnapshot(qc, userId);
  stampEpoch(userId, epoch);
}

async function hydrateSnapshot(qc: QueryClient, userId: string): Promise<void> {
  const snap = await read(userId);
  mirrorCache = { userId, snap };
  for (const [key, entry] of Object.entries(snap)) {
    if (!entry) continue;
    // A list keyed with a parameter is restored under the key the screen asks for, not the name
    // it is stored under.
    if (entry.queryKey) qc.setQueryData(entry.queryKey, entry.data, { updatedAt: entry.savedAt });
    else if ((OFFLINE_KEYS as readonly string[]).includes(key))
      qc.setQueryData([key], entry.data, { updatedAt: entry.savedAt });
  }
}

/**
 * Takes a deleted invoice out of the saved copy of the lists (and drops its own saved copy), so a
 * restart does not bring it back from the device while the full history is still downloading.
 */
export async function forgetInvoiceInMirror(userId: string, invoiceId: string): Promise<void> {
  if (!userId) return;
  const snap = await currentSnapshot(userId);
  const invoiceLists = ["invoices", "invoices_recent", "invoices_page"];
  for (const key of Object.keys(snap)) {
    if (!invoiceLists.includes(key.split(":")[0] ?? "")) continue;
    const entry = snap[key];
    if (entry && Array.isArray(entry.data))
      snap[key] = { ...entry, data: (entry.data as Invoice[]).filter((r) => r.id !== invoiceId) };
  }
  delete (snap as Record<string, unknown>)[`invoice:${invoiceId}`];
  mirrorCache = { userId, snap };
  await writeRaw(userId, serializeSnapshot(snap));
}

/** Reads one mirrored entry. Defaults to the last signed-in user (the fetch fallback path). */
/** The user the device last saved data for. Answers with no connection, unlike the auth API. */
export async function lastUserId(): Promise<string | null> {
  try {
    return await lastUser();
  } catch {
    return null;
  }
}

export async function readOfflineEntry<T = unknown>(
  key: string,
  userId: string | null = null,
): Promise<T | undefined> {
  // The signed-in user first: «last user» is whoever used the phone before, and a second user on the
  // same phone must not read the first one's saved lists.
  const uid = userId ?? storedUserId() ?? (await lastUser());
  return (await read(uid))[key]?.data as T | undefined;
}

/* ---- invoice lines kept for the reports and profits screens ---- */

const LINES_KEY = (userId: string) => `${VERSION}:lines:${userId}`;

/**
 * The lines of the last N days, so the reports, the profits and the uncosted-items screens open
 * with no connection instead of waiting on a request that cannot finish. Kept apart from the list
 * snapshot: it is big and only changes when it is refreshed, while the snapshot is rewritten on
 * every change to any list.
 */
export interface LinesMirror {
  rows: Invoice[];
  /** The start of the window that was saved (ISO), or null when every line ever written was. */
  fromIso: string | null;
  savedAt: number;
}

/**
 * The last mirror already parsed in this session.
 *
 * A year of lines is around 20 MB of JSON, and every screen that needs the copy used to parse all
 * of it again: several hundred milliseconds of freeze each time on the phone. The stamp inside the
 * text is read cheaply first, so an unchanged mirror is answered from memory without parsing.
 */
let parsedLines: { uid: string; savedAt: number; mirror: LinesMirror } | null = null;

export async function readLinesMirror(userId?: string | null): Promise<LinesMirror | undefined> {
  const uid = userId ?? (await lastUser());
  if (!uid) return undefined;
  const text = await readRawKey(LINES_KEY(uid));
  if (!text) {
    parsedLines = null;
    return undefined;
  }
  const stamp = Number(/"savedAt":(\d+)/.exec(text)?.[1] ?? NaN);
  if (parsedLines && parsedLines.uid === uid && Number.isFinite(stamp) && parsedLines.savedAt === stamp) {
    return parsedLines.mirror;
  }
  try {
    const v = JSON.parse(text) as LinesMirror;
    if (!Array.isArray(v?.rows)) return undefined;
    if (Number.isFinite(stamp)) parsedLines = { uid, savedAt: stamp, mirror: v };
    return v;
  } catch {
    return undefined;
  }
}

/**
 * Saves what a screen just fetched, keeping whatever the device already had.
 *
 * Every successful reports fetch passes through here, so the copy on the device heals itself: a
 * day the 90-day warm-up failed still ends up with the month the person actually opened, and a
 * newer copy of an invoice replaces the older one instead of sitting beside it.
 */
export async function saveLinesFromQuery(
  rows: Invoice[],
  fromIso: string | null,
  userId?: string | null,
): Promise<void> {
  const uid = userId ?? (await lastUser());
  if (!uid) return;
  const existing = await readLinesMirror(uid);
  if (!existing) {
    await writeLinesMirror(uid, rows, fromIso);
    return;
  }
  // The wider of the two windows is the one the merged copy can honestly claim.
  const from =
    existing.fromIso === null || fromIso === null
      ? null
      : existing.fromIso < fromIso
        ? existing.fromIso
        : fromIso;
  const byId = new Map(existing.rows.map((r) => [r.id, r]));
  for (const r of rows) byId.set(r.id, r);
  const all = [...byId.values()].filter((r) => !from || r.created_at >= from);
  await writeLinesMirror(uid, all, from);
}

export async function writeLinesMirror(
  userId: string,
  rows: Invoice[],
  fromIso: string | null,
): Promise<void> {
  if (!userId) return;
  const snap: LinesMirror = { rows, fromIso, savedAt: Date.now() };
  await writeRawKey(LINES_KEY(userId), JSON.stringify(snap));
  // The copy just written is the one every screen will read next: keep it parsed.
  parsedLines = { uid: userId, savedAt: snap.savedAt, mirror: snap };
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
    void (async () => {
      // Merge into what is already saved: a list that is not currently loaded (or whose last
      // fetch failed) keeps its older entry instead of being dropped from the mirror.
      const snap = await currentSnapshot(userId);
      for (const q of qc.getQueryCache().getAll()) {
        const k = q.queryKey;
        if (!Array.isArray(k) || k.length === 0) continue;
        const base = String(k[0]);
        if (!(OFFLINE_KEYS as readonly string[]).includes(base)) continue;
        if (q.state.status !== "success" || q.state.data === undefined) continue;
        // A list that came back empty because the device had nothing for it is not a real list:
        // saving it would make the next start read "there is nothing" with no warning at all.
        if (isNotLoaded(base)) continue;
        const name =
          k.length === 1
            ? base
            : `${base}:${k
                .slice(1)
                .map((part) => String(part))
                .join(":")}`;
        // The stamp has to be the moment this data really came from the server. Stamping the
        // moment it was written said "just now" about a copy the server never answered for, so the
        // banner and the "last updated" line both claimed a freshness the device did not have.
        const served = servedSavedAt(base);
        const data =
          base === "invoices" && Array.isArray(q.state.data)
            ? slimInvoices(q.state.data as Invoice[])
            : q.state.data;
        snap[name] = {
          data,
          savedAt: served ?? (q.state.dataUpdatedAt || Date.now()),
          queryKey: k.map((part) => String(part)),
        };
      }
      // Lines of invoices that were opened (their detail query is ["invoice", id]).
      for (const q of qc.getQueryCache().getAll()) {
        const k = q.queryKey;
        if (
          Array.isArray(k) &&
          k.length === 2 &&
          k[0] === "invoice" &&
          typeof k[1] === "string" &&
          q.state.status === "success" &&
          q.state.data
        ) {
          snap[`invoice:${k[1]}`] = { data: q.state.data, savedAt: q.state.dataUpdatedAt || Date.now() };
        }
      }
      mirrorCache = { userId, snap };
      await writeRaw(userId, serializeSnapshot(snap));
      await setLastUser(userId);
    })();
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

/**
 * Throws away everything this device saved for this user: the mirrored lists, the invoice lines
 * kept for the reports, and the "last live" stamp. Everything in there came from the server and can
 * be downloaded again. Nothing that exists only on the device lives here: queued invoices, queued
 * writes and their receipt photos are kept elsewhere, and the caller refuses to run while any exist.
 */
export function clearOfflineMirror(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(offlineStorageKey(userId));
    localStorage.removeItem(LINES_KEY(userId));
    localStorage.removeItem(LAST_LIVE_KEY);
  } catch {
    // Storage disabled: nothing was saved in the first place.
  }
  mirrorCache = null;
  parsedLines = null;
  lastLiveAt = 0;
}

export function isOfflineNow(): boolean {
  return typeof navigator !== "undefined" && !navigator.onLine;
}

/* ---- figures and lists that came from the device copy instead of the server ---- */

/**
 * What is on screen right now that the server did not answer for, and when that copy was saved.
 *
 * A fallback that says nothing is worse than an error: the screen shows yesterday's totals with
 * the same confidence as live ones. Every screen reads this and says so until a live answer comes.
 */
export interface ServedCopy {
  key: string;
  savedAt: number;
}

const servedCopies = new Map<string, number>();
const servedListeners = new Set<() => void>();

function notifyServed(): void {
  for (const listener of servedListeners) listener();
}

/** Listen for a change in what is being shown from the device copy. Returns unsubscribe. */
export function subscribeServedCopies(listener: () => void): () => void {
  servedListeners.add(listener);
  return () => {
    servedListeners.delete(listener);
  };
}

/** The copies on screen now, oldest first.
 *
 * The array is cached and rebuilt only when the set changes. useSyncExternalStore reads this once
 * during render and again after every commit, and compares the two by identity: a new array each
 * time is an infinite re-render. That is React's «Maximum update depth exceeded» — the screen that
 * converts an order into an invoice died on it the moment it asked whether its prices were the
 * device's copy.
 */
let servedCopiesList: ServedCopy[] | null = null;

export function servedCopiesSnapshot(): ServedCopy[] {
  if (servedCopiesList) return servedCopiesList;
  servedCopiesList = [...servedCopies.entries()]
    .map(([key, savedAt]) => ({ key, savedAt }))
    .sort((a, b) => a.savedAt - b.savedAt);
  return servedCopiesList;
}

export function markServedFromDevice(key: string, savedAt: number): void {
  markServed(key, savedAt);
}

/** Forgets every copy marked as served. For tests: the record is process-wide on purpose. */
export function resetServedCopies(): void {
  servedCopies.clear();
  servedCopiesList = null;
  notifyServed();
}

/**
 * When the copy on screen for this list was saved, or undefined when the answer was live.
 *
 * The saved copy has to keep its own time when it is written back to the device. Writing it with
 * the current time is how yesterday's figures came back labelled as today's.
 */
export function servedSavedAt(key: string): number | undefined {
  return servedCopies.get(key);
}

function markServed(key: string, savedAt: number): void {
  if (servedCopies.get(key) === savedAt) return;
  servedCopies.set(key, savedAt);
  servedCopiesList = null;
  notifyServed();
}

function clearServed(key: string): void {
  if (servedCopies.delete(key)) {
    servedCopiesList = null;
    notifyServed();
  }
}

/* ---- lists the device has nothing for ---- */

/**
 * A list with nothing saved on the device and no answer from the server comes back as an empty
 * list, so the screen can still open. That empty list is a lie unless the screen says so, and
 * "لا توجد فواتير" while the invoices are simply not downloaded is the worst of them. Every key
 * that was answered with a substituted empty value is recorded here until a real answer arrives.
 */
const notLoaded = new Set<string>();
const notLoadedListeners = new Set<() => void>();
let notLoadedVersion = 0;

export function isNotLoaded(key: string): boolean {
  return notLoaded.has(key);
}

/** A number that changes whenever the set changes, for useSyncExternalStore. */
export function notLoadedVersionSnapshot(): number {
  return notLoadedVersion;
}

export function subscribeNotLoaded(listener: () => void): () => void {
  notLoadedListeners.add(listener);
  return () => {
    notLoadedListeners.delete(listener);
  };
}

function markNotLoaded(key: string): void {
  if (notLoaded.has(key)) return;
  notLoaded.add(key);
  notLoadedVersion += 1;
  for (const listener of notLoadedListeners) listener();
}

function clearNotLoaded(key: string): void {
  if (!notLoaded.delete(key)) return;
  notLoadedVersion += 1;
  for (const listener of notLoadedListeners) listener();
}

/* ---- when the server last answered on this device ---- */

const LAST_LIVE_KEY = `${VERSION}:lastlive`;
const liveListeners = new Set<() => void>();

function readLastLive(): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const v = Number(localStorage.getItem(LAST_LIVE_KEY));
    return Number.isFinite(v) && v > 0 ? v : 0;
  } catch {
    return 0;
  }
}

let lastLiveAt = readLastLive();

/** When the server last answered a read here, 0 if never. */
export function lastLiveAtSnapshot(): number {
  return lastLiveAt;
}

export function subscribeLastLive(listener: () => void): () => void {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

function markLive(): void {
  lastLiveAt = Date.now();
  try {
    localStorage.setItem(LAST_LIVE_KEY, String(lastLiveAt));
  } catch {
    // Storage full or disabled: the figure is still right for this session.
  }
  for (const listener of liveListeners) listener();
}

/** The saved copy for key with the time it was saved. */
async function readCopy<T>(key: OfflineKey): Promise<{ data: T; savedAt: number } | undefined> {
  // The session on the device is who is signed in now. The last-user stamp is only the fallback:
  // with two accounts on one phone it handed the second user the first user's saved lists.
  const userId = storedUserId() ?? (await lastUser());
  const snap = await read(userId);
  const own = snap[key];
  if (own) return { data: own.data as T, savedAt: own.savedAt };
  // A list keyed with a parameter is stored as `invoices_page:300`: any saved copy of it will do.
  let best: OfflineEntry | undefined;
  for (const [name, entry] of Object.entries(snap)) {
    if (!entry || !name.startsWith(`${key}:`)) continue;
    if (!best || entry.savedAt > best.savedAt) best = entry;
  }
  return best ? { data: best.data as T, savedAt: best.savedAt } : undefined;
}

/**
 * The one live attempt per list.
 *
 * A second read of the same list cancels the first. Two downloads of one list at once, on a phone
 * that cannot carry one, is how every list stayed on the device copy: each attempt was restarted
 * before the previous one could finish, and the abandoned ones kept asking for pages nobody wanted.
 */
const liveAttempts = new Map<string, AbortController>();

/**
 * Runs fn; when the network cannot answer, falls back to the mirrored value for key and marks it
 * as a copy, so the screens can say the figures are old instead of showing them as live.
 *
 * fn is given an abort signal and must pass it into the request: a read that loses the deadline is
 * cancelled, not left running.
 */
export async function withOfflineFallback<T>(
  key: OfflineKey,
  fn: (signal: AbortSignal) => Promise<T>,
  empty?: T,
  /** Deadline for this read only; the shared one is too short for a figure on a slow link. */
  waitMs: number = NETWORK_WAIT_MS,
): Promise<T> {
  const saved = async (): Promise<T | undefined> => {
    const copy = await readCopy<T>(key);
    if (copy) {
      markServed(key, copy.savedAt);
      clearNotLoaded(key);
      return copy.data;
    }
    return undefined;
  };
  if (isOfflineNow()) {
    // Offline: do not wait on a request that cannot finish. Use the saved copy, else the empty value.
    const copy = await saved();
    if (copy !== undefined) return copy;
    if (empty !== undefined) {
      markNotLoaded(key);
      return empty;
    }
  }
  const controller = new AbortController();
  liveAttempts.get(key)?.abort();
  liveAttempts.set(key, controller);
  try {
    // A connection that reports itself up but carries nothing leaves the request hanging, so every
    // read gets a deadline and the saved copy answers when it passes. The request is cancelled as
    // it is abandoned: nobody is waiting for those pages any more.
    const live = await withDeadlineAbort(fn, waitMs, controller);
    if (live === null) {
      const copy = await saved();
      if (copy !== undefined) return copy;
      if (empty !== undefined) {
        markNotLoaded(key);
        return empty;
      }
      throw new NeedsConnectionError();
    }
    clearServed(key);
    clearNotLoaded(key);
    markLive();
    return live;
  } catch (e) {
    // A refresh that fails for any reason shows the saved copy and says it is one, instead of a
    // blank screen or a number that looks live. Only a key with nothing saved still throws.
    const copy = await saved();
    if (copy !== undefined) return copy;
    if (empty !== undefined) {
      markNotLoaded(key);
      return empty;
    }
    throw e;
  } finally {
    if (liveAttempts.get(key) === controller) liveAttempts.delete(key);
  }
}

/**
 * Whether what the device holds was proven this start to be about the data the company has now.
 *
 * Recorded once, right after the cache is hydrated, because that is the only place that has both
 * the epoch the server is on and the stamp the device carries. Screens ask this before printing a
 * figure that came from the device.
 *
 * Proof is one of two things: the epoch was read and the device's stamp is that same epoch, or the
 * epoch could not be read and the device knew one from an earlier start (the copy survived the
 * check then). A copy that was never stamped, or a start that could not read the epoch on a device
 * that has never stamped one, proves nothing - the figures in it may describe a company that no
 * longer exists, and a wrong number believed to be right is worse than a dash.
 */
export function recordCopyFreshness(userId: string, epoch: string | null): void {
  const stored = storedDataEpoch(userId);
  copyProvablyCurrent = epoch ? stored === epoch : stored !== null;
}

let copyProvablyCurrent = false;

export function savedCopyProvablyCurrent(): boolean {
  return copyProvablyCurrent;
}
