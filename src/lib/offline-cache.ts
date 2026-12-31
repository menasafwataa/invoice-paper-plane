import { isLocalOnly, mayPush } from "./local-only";
import type { QueryClient } from "@tanstack/react-query";
import type { Invoice } from "./types";
import { NeedsConnectionError, NETWORK_WAIT_MS, isNetworkFailure, withDeadlineAbort } from "./offline-errors";
import { storedUserId } from "./auth-session";
import { cacheScope } from "./scope";
import { offlineEntryAliases, offlineEntryName } from "./offline-names";
import { noteDownloadRequest } from "./download-stats";
import { openTraceEnabled, traceNow, traceOpen, traceSince } from "./open-trace";
import { noteDbDelete, noteDbWrite } from "./db-write-through";
import { noteMirrorEvent } from "./mirror-log";
import { buildInfo } from "./build-info";
import { bumpDocLinesGeneration } from "./invoice-lines-union";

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
/**
 * One record per mirrored entry, keyed `${userKey}|${name}`.
 *
 * The copy used to be a single JSON blob, so a change to any list rewrote all of it and the whole
 * thing was stringified on the main thread - megabytes of it, several times a minute on a busy
 * morning. A record per entry means a change writes a few kilobytes, and nothing is stringified at
 * all: IndexedDB keeps the objects as they are.
 */
const DB_ENTRIES = "entries";
/** The stamp that changes on every write, so a read knows the copy it parsed is still current. */
const DB_META = "meta";
/**
 * A copy this big is never written to localStorage: that write is synchronous on the main thread
 * and the quota is about 5 MB, so the attempt fails and the attempt itself stalls the screen.
 */
const LOCAL_COPY_LIMIT = 1_000_000;
/** How many opened invoices keep their lines in the copy. The oldest are dropped first. */
/**
 * **سقف صفوف المستندات** (٢٦ ديسمبر ٢٠٢٦): كان ٢٠٠ — يعني على جهاز فيه ١٠ آلاف فاتورة، أي صف
 * `invoice:<id>` غير آخر ٢٠٠ كان **بيتمسح من الجهاز** مع كل كتابة نسخة. صف المستند هو الحقيقة
 * (القوايم مرايا)، فمسحه فقد بيانات حقيقي. السقف اترفع، **والصفوف الحديثة ما بتتمسحش أبدًا** —
 * اللي بيتشال هو القديم اللي عدّى عليه شهر ومعندناش مساحة.
 */
export const INVOICE_ENTRY_LIMIT = 2000;
const INVOICE_ENTRY_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Query keys mirrored offline; each matches the query key used in data.ts. */
/** Deadline for the server figures (balances, home totals, aging): small answers, slow link. */
export const FIGURE_WAIT_MS = 15_000;
/**
 * Deadline for the two lists every party balance is built from (invoices, payments).
 *
 * Four seconds is enough for a small answer and not for ten pages of invoices over a phone link, so
 * the balance used to be computed from whatever copy the device held from the last fast read: a
 * customer read 2,118 on the phone and 3,652 in the database, and nothing on screen said so. The
 * lists are allowed to take their time; only if they still have not arrived does the saved copy
 * answer, and then the screen says the number is from a copy.
 */
export const LIST_WAIT_MS = 30_000;
/**
 * No deadline at all: the read finishes however long it takes.
 *
 * A balance is a sum over every document, so half the documents is not half a balance, it is a wrong
 * number. The two document lists therefore never give up on a live answer: they either arrive whole
 * or the read fails, and a failed read is the only thing that lets the saved copy answer.
 */
export const NO_DEADLINE = 0;

export const OFFLINE_KEYS = [
  "orders",
  "wanted",
  "products",
  "product_categories",
  "customers",
  "suppliers",
  "invoices",
  "invoice_items",
  "invoices_recent",
  "invoices_page",
  "home_summary",
  "party_balances",
  "doc_counts",
  "party_aging",
  "party_invoices",
  "party_payments",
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
  "stock_movements",
  "quotations",
  "visits",
  "promotions",
  "advances",
  "targets",
  "activity",
] as const;
export type OfflineKey = (typeof OFFLINE_KEYS)[number];

/**
 * **قوايم مش بتتحفظ على الجهاز** (٢٦ ديسمبر ٢٠٢٦، طلب من مينا).
 *
 * `doc_counts` رقم **محسوب لحظيًا** من الصفوف اللي على الجهاز (`docCountsQuery`)، مش حقيقة بتتخزن.
 * كان بيتحفظ كصف مرآة (`…|doc_counts`) بيتكتب مرة وبعدها بيقف على `{"invoices":0,"payments":0}`
 * — والاسترجاع كان بيحقنه في الكاش كقيمة «محفوظة»، فأي حد بيقيس التخزين يشوف أصفار مالهاش علاقة
 * بالصفوف الموجودة. الصف ده بيتشال: مفيش كتابة، مفيش حقن، والصف القديم بيتمسح من الأجهزة.
 */
export const NOT_MIRRORED: readonly string[] = ["doc_counts"];
function isMirrored(base: string): boolean {
  return (OFFLINE_KEYS as readonly string[]).includes(base) && !NOT_MIRRORED.includes(base);
}

export interface OfflineEntry {
  data: unknown;
  savedAt: number;
  /**
   * The query key the data belongs to, for a list keyed with a parameter (the newest invoices are
   * `["invoices_page", 300]`). Without it the copy is saved under a name no screen ever asks for,
   * which is why the invoice list came back empty offline even after it had been used online.
   */
  queryKey?: string[];
  /**
   * The moment a change on this device moved this list, when the new list had not been fetched yet.
   * The copy is still served (a phone with no link has nothing better), but it is never treated as
   * fresh again: the next read asks the server, even when the copy was written a second ago.
   */
  staleAt?: number;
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
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
        if (!db.objectStoreNames.contains(DB_ENTRIES)) db.createObjectStore(DB_ENTRIES);
        if (!db.objectStoreNames.contains(DB_META)) db.createObjectStore(DB_META);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      // Another tab holding the old connection blocks the upgrade. Waiting on that is a screen
      // that never opens: the copy is a cache, and a session without it still runs.
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

/**
 * **سقف على كل قراءة محلية** (٢٧ ديسمبر ٢٠٢٦، «بيجيب الفواتير... للأبد» ثم إغلاق البرنامج).
 *
 * معاملة IndexedDB ما خلصتش (اتصال اتقفل، أو حدث ما وصلش بعد إعادة تشغيل الـWebView) كانت
 * بتسيّب الشاشة على اللودر للأبد: مفيش مهلة على أي قراءة محلية. القراءة من الجهاز مستحيل تعلّق
 * أكتر من `LOCAL_READ_MS`؛ بعدها بترجع البديل، والشاشة تقول اللي حصل بدل ما تفضل مستنية.
 */
export const LOCAL_READ_MS = 2500;


/**
 * دفعة واحدة من `entries` — بمعاملة صغيرة، وبمحاولة تانية لو المهلة عدّت.
 *
 * **ممنوع النقص الساكت** (٢٧ ديسمبر ٢٠٢٦): لو المهلة عدّت على دفعة، القراءة كانت بتعمل `break`
 * وبترجّع اللي معاها كأنه كل حاجة — بنود ناقصة وأرقام قصيرة من غير أي رسالة. دلوقتي: محاولة
 * تانية، ولو فشلت الاتنين بترجّع `null` — والمستدعي بيقول إن البيانات ناقصة، مش بيعرض رقم قصير.
 */
async function readEntryBatch(
  db: IDBDatabase,
  range: IDBKeyRange,
  what: string,
): Promise<{ keys: IDBValidKey[]; values: unknown[] } | null> {
  const attempt = () =>
    boundedRead<{ keys: IDBValidKey[]; values: unknown[] } | null>(
      new Promise<{ keys: IDBValidKey[]; values: unknown[] }>((resolve) => {
        try {
          const tx = db.transaction(DB_ENTRIES, "readonly");
          const store = tx.objectStore(DB_ENTRIES);
          const keyReq = store.getAllKeys(range, READ_BATCH_ROWS);
          const valReq = store.getAll(range, READ_BATCH_ROWS);
          tx.oncomplete = () =>
            resolve({ keys: (keyReq.result ?? []) as IDBValidKey[], values: (valReq.result ?? []) as unknown[] });
          tx.onerror = () => resolve({ keys: [], values: [] });
          tx.onabort = () => resolve({ keys: [], values: [] });
        } catch {
          resolve({ keys: [], values: [] });
        }
      }),
      null,
      what,
    );
  const first = await attempt();
  if (first !== null) return first;
  return await attempt();
}

/**
 * آخر قراءة مقسّمة: هل رجعت كل الصفوف؟ `false` معناها إن فيه دفعة فشلت كل محاولاتها.
 *
 * المستهلك: `src/routes/_authenticated/invoices.tsx` — بيقراه بعد كل قراءة، بيعيد المحاولة مرة في
 * الخلفية، وبعدها بيعرض `IncompleteDocsNote` (سطر واحد هادي). النتيجة الناقصة ما بتتخزّنش في
 * `invoiceDocsCache` (`readInvoiceDocuments`).
 */
let entriesReadComplete = true;
export function lastEntriesReadWasComplete(): boolean {
  return entriesReadComplete;
}

/** صفوف كل دفعة في القراءة من `entries` — معاملة صغيرة تقفل بسرعة، والرسم بياخد فرصته بينها. */
const READ_BATCH_ROWS = 400;

function boundedRead<T>(work: Promise<T>, fallback: T, what: string): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => {
      try {
        traceOpen(`local:${what}`, `stalled ${LOCAL_READ_MS}ms`);
      } catch {
        /* التتبّع تحسين، مش شرط */
      }
      resolve(fallback);
    }, LOCAL_READ_MS);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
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
    const text = await boundedRead(new Promise<string | null>((resolve) => {
      try {
        const tx = db.transaction(DB_STORE, "readonly");
        const req = tx.objectStore(DB_STORE).get(key);
        req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : null);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    }), null, "snapshot");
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
    // instead of silently freezing the mirror. The copy is only retried in localStorage while it
    // fits there: a multi-megabyte synchronous write against a 5 MB quota fails anyway, and the
    // attempt alone stalls the screen for long enough to look like a freeze.
    if (text.length > LOCAL_COPY_LIMIT) {
      console.warn(
        "offline mirror: IndexedDB refused the write and the copy is too big for localStorage, the mirror stays as it was",
      );
      return;
    }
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
        ? "offline mirror: IndexedDB write failed, kept the copy in localStorage"
        : "offline mirror: IndexedDB and localStorage writes both failed, the mirror stays as it was",
    );
    if (!stored) return;
    // The stale IndexedDB copy is dropped, because reads prefer it and it would shadow the newer
    // one. Only for a copy small enough to have been written above.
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
  if (text.length > LOCAL_COPY_LIMIT) {
    // No IndexedDB on this device, and the copy is too big to write here: the mirror stays as it
    // was. A synchronous multi-megabyte write against a 5 MB quota fails, and the attempt alone
    // stalls the screen for long enough to look like a freeze.
    console.warn(
      "offline mirror: the copy is too big for localStorage, the mirror stays as it was",
    );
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
/**
 * A small stamp beside the copy that changes every time the copy is written.
 *
 * The copy itself is megabytes; asking "is what I parsed still what is on the device?" by reading
 * it again costs more than the lists themselves. The stamp is a few bytes and is shared by every
 * tab, so a write from another tab is noticed too.
 */
/** The key space of one user's records in the entries store. */
const entryPrefix = (userId: string) => `${userKey(userId)}|`;

/** Every entry saved for this user, or null when this device has none of them yet. */
async function entriesRead(db: IDBDatabase, prefix: string): Promise<OfflineSnapshot | null> {
  const out: OfflineSnapshot = {};
  let any = false;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(DB_ENTRIES, "readonly");
      const req = tx
        .objectStore(DB_ENTRIES)
        .openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        any = true;
        out[String(cursor.key).slice(prefix.length)] = cursor.value as OfflineEntry;
        cursor.continue();
      };
      req.onerror = () => resolve();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  return any ? out : null;
}

/**
 * One entry by its own name, without reading the rest of the copy.
 *
 * Every list read used to walk the whole snapshot: opening «العملاء» deserialized the invoice
 * history, the lines and every other list on the phone (5.7 MB on his account) to get 204 rows.
 * That is what kept a screen at two seconds after the copy was already on the device (Mena,
 * 16 December 2026). The records are stored one per list, so one list is one read.
 */
/**
 * **كل قراءة صف بتمر من الكاش** (٢٤ ديسمبر ٢٠٢٦، قياس التنقل).
 *
 * الكاش كان في `readEntryNamed` بس، واللي بيقرا بـ`entryGet` على طول (`readSavedListLoose`، خطوط
 * الفواتير، الأرصدة) كان بيفك القايمة من IndexedDB في كل تنقلة: `onsuccess` ٣٩٦ مللي + GC ٣٩٦
 * في الدوسة الواحدة على vc254، والتنقل فضل ~٣٢٠ مللي.
 *
 * الكاش هنا بيغطي كل المستدعين: بصمة صغيرة للاسم، ولو زي اللي في الكاش مفيش فك خالص.
 */
async function entryGet(db: IDBDatabase, key: string): Promise<OfflineEntry | null> {
  return boundedRead(entryGetNow(db, key), null, "entry");
}

async function entryGetNow(db: IDBDatabase, key: string): Promise<OfflineEntry | null> {
  const cut = key.indexOf("|");
  const prefix = cut >= 0 ? key.slice(0, cut + 1) : "";
  const rev = prefix ? (await metaGet(db, `${key}.rev`)) || (await metaStamp(db, prefix)) : "";
  if (rev) {
    const hit = entryCacheGet(key, rev);
    if (hit !== CACHE_MISS) return (hit as OfflineEntry | undefined) ?? null;
  }
  const entry = await entryGetRaw(db, key);
  if (rev) entryCachePut(key, rev, entry ?? undefined);
  return entry;
}

async function entryGetRaw(db: IDBDatabase, key: string): Promise<OfflineEntry | null> {
  return new Promise<OfflineEntry | null>((resolve) => {
    try {
      const tx = db.transaction(DB_ENTRIES, "readonly");
      const req = tx.objectStore(DB_ENTRIES).get(key);
      req.onsuccess = () => resolve((req.result as OfflineEntry | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** The newest entry whose name starts with `prefix` (the `key:param` copies). */
async function newestEntryWithPrefix(db: IDBDatabase, prefix: string): Promise<OfflineEntry | null> {
  return new Promise<OfflineEntry | null>((resolve) => {
    let best: OfflineEntry | null = null;
    try {
      const tx = db.transaction(DB_ENTRIES, "readonly");
      const req = tx.objectStore(DB_ENTRIES).openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        const entry = cursor.value as OfflineEntry;
        if (entry && (!best || Number(entry.savedAt) > Number(best.savedAt))) best = entry;
        cursor.continue();
      };
      req.onerror = () => resolve(best);
      tx.oncomplete = () => resolve(best);
      tx.onerror = () => resolve(best);
      tx.onabort = () => resolve(best);
    } catch {
      resolve(null);
    }
  });
}

/**
 * **كل الصفوف تحت بادئة** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc370: `doc_counts` = ٠ وفي التخزين **٧ صفوف
 * `invoice:<id>`**).
 *
 * القوايم (`invoices` · `invoices_full`) هي كاشات بتتكتب في لحظات مختلفة، وممكن تفضل فاضية أو قديمة،
 * لكن صف المستند نفسه (`invoice:<id>`) بيتكتب **مع كل حفظ**. الدالة دي بترجّع الصفوف دي كلها —
 * احتياطي لما القوايم تطلع فاضية والبيانات موجودة.
 */
/**
 * **بنود الفواتير من صفوف المستندات** (٢٦ ديسمبر ٢٠٢٦).
 *
 * الحفظ بيكتب الفاتورة وبنودها في صف واحد (`invoice:<id>`)، ومش بيكتب قايمة `invoice_items` خالص.
 * كل قارئ للبنود (التقرير، `/uncosted`، والتصدير) لازم يقرا من نفس المكان ده — دالة واحدة، مصدر واحد.
 *
 * والبند المخزّن **مالوش `invoice_id`**، فبنحطه من صف الفاتورة نفسه؛ من غيره السطر بيروح لفاتورة
 * مش معروفة والفاتورة تطلع بلا بنود.
 */
/** كل صفوف المستندات تحت المستخدم ده، أي نطاق كاش. */
async function anyScopeInvoiceDocs(userId: string): Promise<Array<Record<string, unknown>>> {
  const db = await openDb().catch(() => null);
  if (!db) return [];
  const base = `ocache-v2:u:${userId}:`;
  const out: Array<Record<string, unknown>> = [];
  entriesReadComplete = true;
  /**
   * **نفس إصلاح `readEntriesWithPrefix`** (٢٧ ديسمبر ٢٠٢٦): ممنوع `setTimeout` جوه دورة cursor —
   * المعاملة بتقفل والـ`continue` بيرمي، والقراءة ما بترجعش.
   */
  const end = `${base}\uffff`;
  let after: string | null = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const range = after
      ? IDBKeyRange.bound(after, end, true, false)
      : IDBKeyRange.bound(base, end, false, false);
    const batch = await readEntryBatch(db, range, "documents-any-scope");
    if (batch === null) {
      // دفعة فشلت مرتين: ممنوع نرجّع اللي معانا كأنه كل حاجة.
      entriesReadComplete = false;
      break;
    }
    if (batch.values.length === 0) break;
    batch.values.forEach((value, i) => {
      if (!String(batch.keys[i] ?? "").includes("|invoice:")) return;
      const row = ((value as { data?: Record<string, unknown> })?.data ?? value) as Record<string, unknown>;
      if (row && typeof row === "object") out.push(row);
    });
    const lastKey = batch.keys[batch.keys.length - 1];
    if (lastKey === undefined || batch.values.length < READ_BATCH_ROWS) break;
    after = String(lastKey);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return out;
}

export async function invoiceItemsFromDocuments(userId: string): Promise<Array<Record<string, unknown>>> {
  if (!userId) return [];
  let docs = await readEntriesWithPrefix<Record<string, unknown>>(userId, "invoice:").catch(() => []);
  /**
   * **قراءة عبر كل النطاقات** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc381: القايمة بقت ٦٠٠ صح، والمخزون فضل
   * ٨ = 10−2). `readEntriesWithPrefix` بتبني المفتاح من `userKey` اللي فيه **نطاق الكاش الحالي**؛
   * لو النطاق وقت القراءة مختلف عن اللي الصفوف اتكتبت بيه، بترجع فاضي — والبنود ترجع لصورة قديمة.
   * القاعدة: صفوف المستند بتتقرا من أي نطاق تحت نفس المستخدم، زي الطابور.
   */
  if (docs.length === 0) docs = await anyScopeInvoiceDocs(userId).catch(() => []);
  if (docs.length === 0) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const doc of docs) {
    const lines = doc?.["invoice_items"];
    if (!Array.isArray(lines)) continue;
    const id = typeof doc["id"] === "string" ? (doc["id"] as string) : "";
    for (const line of lines) {
      if (!line || typeof line !== "object") continue;
      const row = line as Record<string, unknown>;
      out.push(row["invoice_id"] ? row : { ...row, invoice_id: id });
    }
  }
  return out;
}

/**
 * **صفوف المستندات بكاش في الذاكرة** (٢٦ ديسمبر ٢٠٢٦، قياس: مسح ١٠٬٨٠٥ مستند `invoice:` =
 * ١٨٩–١٩٤ مللي في متصفح على الكمبيوتر، والصفوف الحقيقية أكبر من كده ٥ مرات — يعني ثانية أو أكتر
 * على تليفون. `invoicesForScreen` بتعمل المسح ده في **كل نداء**، والتنقل بيعيد النداء
 * (`staleTime: 0`)، فكل شاشة كانت بتدفع التمن كامل من غير ما يكون فيه جديد.
 *
 * الكاش بيتبطّ بالمستخدم، وبيتفرّغ من مكان الكتابة الوحيد (`writeOfflineEntryOnly`) لما يتكتب أي
 * `invoice:<id>` — يعني أي حفظ أو تعديل بيبطّله، ومفيش صف قديم بيفضل في الذاكرة.
 */
let invoiceDocsCache: { uid: string; rows: unknown[] } | null = null;

export async function readInvoiceDocuments<T = unknown>(userId: string): Promise<T[]> {
  if (!userId) return [];
  if (invoiceDocsCache && invoiceDocsCache.uid === userId) return invoiceDocsCache.rows as T[];
  const rows = await readEntriesWithPrefix<T>(userId, "invoice:");
  /**
   * **القراءة الناقصة ما تتخزّنش** (٣١ ديسمبر ٢٠٢٦): لو دفعة فشلت، `readEntriesWithPrefix` بترجّع
   * اللي معانا وتعلّم `entriesReadComplete = false`. تخزين النتيجة دي كان بيخلّي النقص **دائم**
   * للجلسة: كل نداء بعدها بياخد الكاش الفاضي، والقايمة تتكتب بصفوف بلا بنود، والميمو في
   * `invoicesForScreen` يبني فوقها. الدليل: اختبار `save-then-list` كان بيفشل في الدفعة المتوازية،
   * ولما أضفت نداء قراءة إضافي قبله عدّى — أي إن النقص كان في الكاش مش في القراءة الجديدة.
   */
  if (lastEntriesReadWasComplete()) invoiceDocsCache = { uid: userId, rows: rows as unknown[] };
  return rows;
}

/** بطّل كاش المستندات — بيتنادى من الكتابة (حفظ/تعديل) ومن أي مسح للتخزين. */
export function forgetInvoiceDocuments(): void {
  invoiceDocsCache = null;
  // فهرس بنود المستندات (بحث الأصناف) بيتبني من الكاش ده، فلازم يتبني تاني بعد أي كتابة.
  bumpDocLinesGeneration();
}

/**
 * **مستندات فواتير بعينها، من أي نطاق** (٢٨ ديسمبر ٢٠٢٦، بوابة: ٨ فواتير محلية مستندها على الجهاز
 * بمفتاح `ocache-v2:u:<user>:<scope>|invoice:<uuid>`، والتصدير بيطلع بصفر بنود).
 *
 * `readOfflineEntry("invoice:<id>")` بتبني المفتاح من **نطاق الكاش الحالي**؛ ولو النطاق وقت التصدير
 * مختلف عن اللي الصفوف اتكتبت بيه، القراءة بترجع فاضي — وده اللي كان بيحصل. هنا بنمسح **كل** نطاقات
 * المستخدم مرة واحدة، وبنجمع اللي معرّفه في `ids` بس.
 */
export async function readInvoiceDocsFor(
  userId: string,
  ids: ReadonlySet<string>,
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (!userId || ids.size === 0) return out;
  const db = await openDb().catch(() => null);
  if (!db) return out;
  const base = `ocache-v2:u:${userId}:`;
  const end = `${base}\uffff`;
  let after: string | null = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const range = after ? IDBKeyRange.bound(after, end, true, false) : IDBKeyRange.bound(base, end, false, false);
    const batch = await readEntryBatch(db, range, "doc-by-id");
    if (!batch || batch.values.length === 0) break;
    for (let i = 0; i < batch.keys.length; i += 1) {
      const key = String(batch.keys[i]);
      const at = key.lastIndexOf("|invoice:");
      if (at < 0) continue;
      const id = key.slice(at + "|invoice:".length);
      if (!ids.has(id) || out.has(id)) continue;
      const entry = batch.values[i] as OfflineEntry | undefined;
      if (entry?.data !== undefined) out.set(id, entry.data as Record<string, unknown>);
    }
    if (out.size === ids.size) break;
    const lastKey = batch.keys[batch.keys.length - 1];
    if (lastKey === undefined || batch.values.length < READ_BATCH_ROWS) break;
    after = String(lastKey);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return out;
}

export async function readEntriesWithPrefix<T = unknown>(userId: string, prefix: string): Promise<T[]> {
  if (!userId || !prefix) return [];
  const db = await openDb().catch(() => null);
  const out: T[] = [];
  entriesReadComplete = true;
  if (!db) return out;
  const full = entryPrefix(userId) + prefix;
  /**
   * **دفعات بمعاملات صغيرة، مش cursor بـsetTimeout** (٢٧ ديسمبر ٢٠٢٦ — السبب الجذري للودر الأبدي).
   *
   * القراءة كانت بتمشي cursor، وكل ١٥٠ صف بتعمل `setTimeout(() => cursor.continue(), 0)` عشان
   * تسيب الـmain thread يرسم. الـsetTimeout بيخرج من الميكروتاسك، فمعاملة IndexedDB بتقفل
   * (auto-commit) قبل `cursor.continue()` — والنداء بيرمي
   * `TransactionInactiveError: The transaction has finished`، والـpromise ما بتتحلّش، فالشاشة
   * تفضل على «بيجيب الفواتير...» للأبد. على جهاز فيه ١٠٬٨٠٥ مستند دي ٧٢ قفزة، وعلى جهاز فاضي
   * صفر — فما ظهرش في أي تست (مقيس في الهارنس على مخزن حقيقي).
   *
   * دلوقتي: كل دفعة في معاملة لوحدها بـ`getAll(range, count)`، والوقفة بين الدفعات **بعد** ما
   * المعاملة تخلص — فالرسم بياخد فرصته ومفيش `continue` بعد نهاية معاملة.
   */
  const end = `${full}\uffff`;
  let after: string | null = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const range = after
      ? IDBKeyRange.bound(after, end, true, false)
      : IDBKeyRange.bound(full, end, false, false);
    /**
     * **الدفعة الفاشلة بتتعاد قبل ما نستسلم** (٣١ ديسمبر ٢٠٢٦): `readEntryBatch` بتحاول مرتين،
     * وكان أول فشل نهائي بيوقف المشي كله ويرجّع اللي معانا كأنه كل حاجة — تحت حمل (اختبارات
     * متوازية، أو جهاز بطيء بآلاف المستندات) ده معناه قايمة ناقصة بتتعرض كأنها الحقيقة.
     *
     * دلوقتي: ٣ محاولات زيادة بوقفة قصيرة متزايدة. لسه مفيش طريقة نكمّل من غير مفتاح الدفعة
     * الفاشلة، فاللي بيفضل بعد المحاولات هو نفس السلوك القديم + العلم `entriesReadComplete`
     * اللي الشاشة بتقراه.
     */
    let batch = await readEntryBatch(db, range, "documents");
    for (const wait of [25, 75, 200]) {
      if (batch !== null) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
      batch = await readEntryBatch(db, range, "documents");
    }
    if (batch === null) {
      // دفعة فشلت كل المحاولات: ممنوع نرجّع اللي معانا كأنه كل حاجة.
      entriesReadComplete = false;
      break;
    }
    if (batch.values.length === 0) break;
    for (const value of batch.values) {
      const entry = value as OfflineEntry;
      if (entry && entry.data !== undefined) out.push(entry.data as T);
    }
    const lastKey = batch.keys[batch.keys.length - 1];
    if (lastKey === undefined || batch.values.length < READ_BATCH_ROWS) break;
    after = String(lastKey);
    // بعد ما المعاملة خلصت: الرسم بياخد فرصته قبل الدفعة اللي بعدها.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return out;
}

/**
 * The saved copy of one name, read on its own. Falls back to the whole snapshot only when the phone
 * keeps its copy in one record (the older localStorage path).
 */
/**
 * قايمة واحدة على الجهاز — بالمفتاح وبصمة الكتابة (٢٠ ديسمبر ٢٠٢٦).
 *
 * قراءة قايمة الفواتير (٣٨ ألف هيدر) بتكلّف **٤٩ مللي** في كل نداء على نفس الحجم، وشاشة الفواتير
 * بتندها في كل تنقلة (`staleTime: 0`) — يعني التنقل بيدفع تمن قراءة كاملة من غير ما يكون فيه
 * جديد. بصمة الكتابة (`${prefix}rev`) كام بايت وبتتغيّر مع أي كتابة من أي تاب، فالنداء بقى:
 * بصمة صغيرة، ولو زي اللي في الكاش مفيش قراءة خالص.
 */
/**
 * **الكاش ما يخليش القايمة عايشة بعد ما الشاشة تسيبها** (٣٠ ديسمبر ٢٠٢٦).
 *
 * البوابة قاست: الخروج من الشاشة ما بينزّلش الذاكرة (١١٢.٧ بعد الخروج)، والانتقال لشاشة العملاء
 * زوّد ٩٤.٢ ميجا والعدّاد ما نزلش. السبب إن الكاش ده Map على مستوى الموديول بيحتفظ بمصفوفة كاملة
 * لكل اسم — نسخة تانية جنب نسخة react-query، وبتفضل عايشة بعد ما الشاشة تقفل.
 *
 * القوايم الصغيرة بتفضل محفوظة زي ما هي (رخيصة ومحتاجة). الكبيرة (أكتر من HEAVY_CACHED_ROWS صف)
 * بتتحفظ **بمرجع ضعيف**: لو مفيش حد بيرجع للقايمة، الـGC ياخدها، والقراءة الجاية بتفكّها من
 * IndexedDB تاني. **مفيش رقم بيتغيّر** — نفس البيانات بالحرف، اللي يتغيّر هو مين بيمسكها.
 */
const HEAVY_CACHED_ROWS = 1000;
type CachedEntry = { data: unknown; savedAt: number };
type EntryCacheSlot = { rev: string; entry: CachedEntry | undefined; weak?: WeakRef<CachedEntry> };
const entryCache = new Map<string, EntryCacheSlot>();
const weakRefOk = typeof WeakRef === "function";

function entryCachePut(key: string, rev: string, entry: CachedEntry | undefined): void {
  const heavy = !!entry && Array.isArray(entry.data) && (entry.data as unknown[]).length > HEAVY_CACHED_ROWS;
  if (heavy && weakRefOk) entryCache.set(key, { rev, entry: undefined, weak: new WeakRef(entry as CachedEntry) });
  else entryCache.set(key, { rev, entry });
}

const CACHE_MISS = Symbol("cache-miss");

function entryCacheGet(key: string, rev: string): CachedEntry | undefined | typeof CACHE_MISS {
  const hit = entryCache.get(key);
  if (!hit || hit.rev !== rev) return CACHE_MISS;
  if (hit.weak) return hit.weak.deref() ?? CACHE_MISS;
  return hit.entry;
}

/**
 * **الصف بوقت كتابته** (٢٧ ديسمبر ٢٠٢٦): قوايم الفواتير بتتكتب بأسماء مختلفة (`invoices` ·
 * `invoices_full:<scope>` · `invoices_recent:<scope>`)، والقراءة كانت بتاخد بالأولوية الاسم مش
 * الأحدث. فتعديل فاتورة (٣٠٠⇒٤٠٠) كان بيتكتب في `invoices:owner` والقايمة تفضل تقرا
 * `invoices_full:owner` **الأقدم** (٠١:٢٥) وتقول ٣٠٠. الدالة دي بترجّع الصف **ووقت كتابته** عشان
 * القارئ يرتّب بالأحدث.
 */
export async function readOfflineEntryStamped<T = unknown>(key: string): Promise<{ data: T; savedAt: number } | undefined> {
  return readEntryNamed<T>(key).catch(() => undefined);
}

async function readEntryNamed<T>(name: string): Promise<{ data: T; savedAt: number } | undefined> {
  const userId = storedUserId() ?? (await lastUser());
  if (!userId) return undefined;
  if (wiping) await wiping;
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    const entry = snap[name];
    return entry ? { data: entry.data as T, savedAt: entry.savedAt } : undefined;
  }
  const key = entryPrefix(userId) + name;
  /**
   * **بصمة لكل اسم، مش بصمة واحدة للكل** (٢٤ ديسمبر ٢٠٢٦، قياس التهنيج).
   *
   * البصمة العامة (`${prefix}rev`) بتتغيّر مع **أي** كتابة، فحفظ سند واحد كان بيلغي كاش كل
   * القوايم — والقراءة اللي بعده بتعيد نسخ الميجابايتات من IndexedDB. القياس: ١٠٩٢ مللي في
   * `onsuccess` + ٨٢٧ مللي `garbage collector` في تنقلة واحدة.
   *
   * دلوقتي: الكتابة بتكتب بصمة للاسم اللي اتغيّر (`rev:<name>`)، والقراءة بتقارن ببصمة الاسم.
   * الأجهزة القديمة اللي معندهاش بصمة اسم بتقع على البصمة العامة زي الأول — مفيش كسر.
   */
  const rev = (await metaGet(db, `${key}.rev`)) || (await metaStamp(db, entryPrefix(userId)));
  if (rev) {
    const hit = entryCacheGet(key, rev);
    if (hit !== CACHE_MISS) return hit as { data: T; savedAt: number } | undefined;
  }
  const entry = await entryGet(db, key);
  const out = entry ? { data: entry.data as T, savedAt: entry.savedAt } : undefined;
  // بصمة فاضية = مفيش كتابة مسجّلة (نسخة قديمة): بنقرا كل مرة زي الأول.
  if (rev) entryCachePut(key, rev, out);
  return out;
}

/** Writes these entries, drops those names, and moves the stamp, in one transaction. */


/**
 * **حارس بنود المستند — لصف واحد** (٢٨ ديسمبر ٢٠٢٦). نفس قاعدة `keepStoredLines` بس للمسار الفردي
 * (`writeOfflineEntryOnly` / `writeOfflineEntry`)، وده المسار اللي بيمر منه **كل حفظ وفتح فاتورة**
 * (`data.ts` بيكتب `invoice:<id>` مباشرة). من غير النسخة دي الحارس كان بيحمي الكتابة الجماعية بس،
 * وده اللي خلّى الـP0 يعدّي.
 */
async function withStoredLines(
  db: IDBDatabase,
  prefix: string,
  name: string,
  entry: OfflineEntry,
): Promise<OfflineEntry> {
  if (!name.startsWith("invoice:")) return entry;
  const incoming = entry?.data as { invoice_items?: unknown } | undefined;
  if (!incoming || !Array.isArray(incoming.invoice_items) || incoming.invoice_items.length > 0) return entry;
  const stored = await entryGet(db, prefix + name).catch(() => undefined);
  const kept = stored?.data as { invoice_items?: unknown } | undefined;
  if (!kept || !Array.isArray(kept.invoice_items) || kept.invoice_items.length === 0) return entry;
  return { ...entry, data: { ...(incoming as object), invoice_items: kept.invoice_items } } as OfflineEntry;
}

/**
 * **بنود الفاتورة ما تتمسحش بكتابة صف بلا بنود** (٢٨ ديسمبر ٢٠٢٦، P0: بنود فواتير مينا نزلت من
 * ٥٤٬٢٩٨ سطر لـ٥٥٠ في ١١ ساعة، وأقدم بند فضل ٢٠٢٦-١٢-١٣ — يعني اللي كان محمّل في الذاكرة بس).
 *
 * البنود عايشة **جوّه صف المستند** (`invoice:<id>`) — `readInvoiceDocuments` بتقرا الأسماء دي. وأي
 * كتابة بتحط صف فيه `invoice_items: []` فوق صف فيه بنود بتمسحها للأبد، والرأس يفضل سليم فمحدش
 * بياخد باله. ده بيحصل لما شاشة تقرا الفاتورة من مصدر **بلا بنود** (قايمة، ملخص، فتح أوفلاين ناقص)
 * وتكتبها في المرآة.
 *
 * الحارس هنا في **نقطة واحدة** كل كتابة مستند بتعدّي عليها: لو الصف الجديد مالوش بنود واللي على
 * الجهاز ليه بنود ⇒ بنود الجهاز بتفضل. مفيش مسح، ومفيش تغيير في أي رقم.
 */
async function keepStoredLines(
  db: IDBDatabase,
  prefix: string,
  snap: OfflineSnapshot,
  put: string[],
): Promise<void> {
  const docs = put.filter((name) => name.startsWith("invoice:"));
  if (docs.length === 0) return;
  for (const name of docs) {
    const incoming = snap[name]?.data as { invoice_items?: unknown } | undefined;
    if (!incoming || !Array.isArray(incoming.invoice_items) || incoming.invoice_items.length > 0) continue;
    const stored = await entryGet(db, prefix + name).catch(() => undefined);
    const kept = stored?.data as { invoice_items?: unknown } | undefined;
    if (!kept || !Array.isArray(kept.invoice_items) || kept.invoice_items.length === 0) continue;
    const entry = snap[name];
    if (!entry) continue;
    snap[name] = { ...entry, data: { ...(incoming as object), invoice_items: kept.invoice_items } } as never;
  }
}

async function entriesPut(
  db: IDBDatabase,
  prefix: string,
  snap: OfflineSnapshot,
  names: string[],
  removeNames: string[] = [],
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    /**
     * **اسم الخطأ ورسالته بيتسجلوا** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد): `false` لوحدها مش بتفرّق بين
     * `QuotaExceededError` و`DataCloneError`. الأول معناه المساحة، والتاني معناه إن **القيمة نفسها**
     * مش قابلة للنسخ (function · Proxy · Symbol · DOM node) — والفرق ده هو اللي بيحدد التصليح.
     */
    lastEntriesPutError = null;
    const fail = (e?: unknown) => {
      const err = (e ?? (tx0 && tx0.error)) as { name?: string; message?: string } | null | undefined;
      lastEntriesPutError = err ? `${err.name ?? "Error"}: ${err.message ?? ""}`.trim() : "entriesPut=false";
      resolve(false);
    };
    let tx0: IDBTransaction | null = null;
    try {
      const tx = db.transaction([DB_ENTRIES, DB_META], "readwrite");
      tx0 = tx;
      const store = tx.objectStore(DB_ENTRIES);
      for (const name of names) {
        const entry = snap[name];
        if (entry) store.put(entry, prefix + name);
        else store.delete(prefix + name);
      }
      for (const name of removeNames) store.delete(prefix + name);
      const stamp = `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
      const meta = tx.objectStore(DB_META);
      meta.put(stamp, `${prefix}rev`);
      /**
       * بصمة لكل اسم اتكتب (٢٤ ديسمبر ٢٠٢٦): القراءة بتقارن ببصمة الاسم، فكتابة سند واحد ما
       * بتلغيش كاش قوايم تانية ما اتغيّرتش.
       */
      for (const name of names) meta.put(stamp, `${prefix}${name}.rev`);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => fail();
      tx.onabort = () => fail();
    } catch (e) {
      fail(e);
    }
  });
}

/** آخر سبب فشل لكتابة صفوف — للاسم والرسالة في سجل المرايا. */
let lastEntriesPutError: string | null = null;

/** One small value out of the meta store, or "" when it was never written. */
async function metaGet(db: IDBDatabase, key: string): Promise<string> {
  return new Promise<string>((resolve) => {
    try {
      const tx = db.transaction(DB_META, "readonly");
      const req = tx.objectStore(DB_META).get(key);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : "");
      req.onerror = () => resolve("");
    } catch {
      resolve("");
    }
  });
}

/** The stamp of this user's copy: a few bytes, and it changes on every write from any tab. */
async function metaStamp(db: IDBDatabase, prefix: string): Promise<string> {  return new Promise<string>((resolve) => {
    try {
      const tx = db.transaction(DB_META, "readonly");
      const req = tx.objectStore(DB_META).get(`${prefix}rev`);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : "");
      req.onerror = () => resolve("");
    } catch {
      resolve("");
    }
  });
}

/** Drops every record of this user's copy (a discarded epoch, or a sign-out). */
async function entriesWipe(db: IDBDatabase, prefix: string): Promise<void> {
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([DB_ENTRIES, DB_META], "readwrite");
      const store = tx.objectStore(DB_ENTRIES);
      const req = store.openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
      tx.objectStore(DB_META).delete(`${prefix}rev`);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

/** Removes the one-blob copy an older version wrote, once its records are in place. */
async function blobDelete(db: IDBDatabase, key: string): Promise<void> {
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
}

/**
 * **ميرور `invoice_items` ما ينقصش أبدًا** (٢٦ ديسمبر ٢٠٢٦، مينا: «٧٠٬٤٨٧ سجل» ثم «١٧٬٠٥٦ سجل»).
 *
 * الحماية مكانها **في الكتابة نفسها**، مش في كل مسار لوحده: أي مسار جديد (تنزيل، نسخة احتياطية،
 * استرجاع، تزامن) بيكتب بنود أقل من اللي على الجهاز = **مرفوض**، والصفوف اللي على الجهاز بتفضل
 * زي ما هي. اللي بيسمح بالنقص هو الحذف الصريح (`removeOfflineEntry`) بس.
 */
const NEVER_SHRINK = ["invoice_items", "invoices", "invoices_recent", "invoices_full", "stock_movements"] as const;

const isNeverShrinkName = (name: string): boolean =>
  NEVER_SHRINK.some((n) => name === n || name.startsWith(`${n}:`) || name.startsWith(`${n}|`));

/** الأسما اللي مسموح تتكتب: البنود بتسقط لو المصفوفة الجديدة أقل من اللي على الجهاز. */
async function namesAllowedToShrink(
  userId: string,
  snap: OfflineSnapshot,
  names: string[],
  opts?: { allowShrink?: boolean },
): Promise<string[]> {
  const keep: string[] = [];
  for (const name of names) {
    if (!isNeverShrinkName(name)) {
      keep.push(name);
      continue;
    }
    const next = snap[name]?.data;
    if (!Array.isArray(next)) {
      keep.push(name);
      continue;
    }
    const before = await readSavedEntryNamed<unknown>(userId, name).catch(() => undefined);
    const onDevice = Array.isArray(before?.data) ? (before.data as unknown[]).length : 0;
    /**
     * **كل كتابة على قوايم الفواتير والسندات بتتطبع بالعدد والنداء والستاك** (٢٨ ديسمبر ٢٠٢٦،
     * بوابة المراجعة: `invoices` ١٠,٨٣٠ ⇒ ٥٠٠ بعد كشف الحساب، ومحدش عارف مين الكاتب). السطر ده
     * هو اللي بيسمّي الكاتب بدل التخمين — وبيتطبع بس على الأسماء دي.
     */
    if (isMirrored(String(name).split(":")[0] ?? "") && /^(invoices|payments)/.test(String(name))) {
      const stack = (new Error().stack ?? "").split("\n").slice(1, 7).join(" <- ");
      console.log(`[mirror-write] ${name} rows=${next.length} stored=${onDevice} :: ${stack}`);
    }
    if (next.length < onDevice) {
      /**
       * **الرفض بيتسجل، مش بيرمي تحذير وخلاص** (٢٧ ديسمبر ٢٠٢٦): الحذف الصريح (`allowShrink`) يعدّي
       * ويتسجل `allowed-shrink`؛ أي تقليص تاني بيترفض ويتسجل بعدد الصفوف قبل/بعد.
       */
      if (opts?.allowShrink) {
        noteMirrorEvent({ name, reason: "allowed-shrink", before: onDevice, after: next.length });
        keep.push(name);
        continue;
      }
      /**
       * **القايمة المقطوعة مش «تقليص»** (٢٨ ديسمبر ٢٠٢٦، كونسول البوابة: `[mirror-write] invoices
       * rows=500 stored=10831` ثم `refused — 500 < 10831`).
       *
       * أول رسم بيحمّل **٥٠٠ صف** بس من قوايم الفواتير (`FIRST_PAINT_ROWS`)، والباقي بييجي بعد الرسم
       * (`hydrateRestAfterPaint`) — ولو الشاشة غيّرت القايمة قبل كده، التكميل ما بيحصلش. بعدها أي
       * كتابة للمرآة بتبعت الـ٥٠٠ صف كأنها القايمة كلها، فالحارس بيرفضها (وهو محق) والمخزَّن يفضل
       * ناقص الصف الجديد.
       *
       * الحل: لما اللي جاي يكون بالظبط سقف أول رسم والمخزَّن أطول، دي **قايمة مقطوعة** — بنضمّها
       * على المخزّنة بالمعرّف (الجاي يكسب لمعرّفه، والباقي من المخزّن بترتيبه)، والصفوف الجديدة
       * اللي مش في المخزّن بتتحط في الأول. مفيش صف بيتشال، ومفيش قايمة مقطوعة بتستبدل الكاملة.
       */
      const cap = FIRST_PAINT_ROWS[String(name).split(":")[0] ?? ""] ?? FIRST_PAINT_ROWS[String(name)];
      const storedRows = Array.isArray(before?.data) ? (before!.data as Array<Record<string, unknown>>) : null;
      /**
       * **أي كتابة ناقصة صف بلا إذن = ضمّ، مش رفض** (٢٨ ديسمبر ٢٠٢٦، كونسول البوابة في الاتجاه
       * التاني: `rows=10831 stored=10832` ⇒ `refused — 10831 < 10832`، والصف الجديد ما بيثبتش).
       *
       * الحارس كان بيرفض أي قايمة أقصر، والرفض بيسيب المخزّن على حاله — فالصف الجديد يضيع. لكن
       * الشاشة اللي بتبعت قايمة أقصر مش «بتحذف»: الحذف الصريح بيبعت `allowShrink` (وبيتسجل
       * `allowed-shrink`). اللي بيوصل هنا قايمة من كاش أول رسم (٥٠٠) أو كاش أقدم من صف اتحفظ.
       * القاعدة: **ضمّ بالمعرّف** — الجاي يكسب لمعرّفه، والباقي من المخزّن، والجديد في الأول. مفيش
       * صف بيتشال من غير `allowShrink`.
       */
      /**
       * **كل كتابة أقصر بلا إذن = ضمّ، مش رفض** (٢٨ ديسمبر ٢٠٢٦، الوالد: «المخزن ما ينقصش على
       * القراءة، والرصيد بعد فتح كشف الحساب = الرصيد قبله»).
       *
       * الضمّ كان شغال في حالتين بس (قايمة بسقف أول رسم ٥٠٠، أو ناقصة صف واحد)، والباقي **مرفوض** —
       * والرفض بيسيب المخزّن زي ما هو بس **الصف الجديد يضيع**. يعني الحارس حمى القايمة القديمة وخسر
       * الجديدة. الضمّ هو الحل الوحيد اللي ما بيخسرش حاجة: الجاي يكسب لمعرّفه، والباقي من المخزّن
       * بترتيبه، والجديد في الأول. الحذف الحقيقي بيعدّي بـ`allowShrink` صريح ومسجّل.
       */
      if (!opts?.allowShrink && storedRows) {
        const incoming = next as Array<Record<string, unknown>>;
        const storedIds = new Set(storedRows.map((r) => String(r?.["id"] ?? "")));
        const incomingById = new Map<string, Record<string, unknown>>();
        for (const row of incoming) {
          const id = String(row?.["id"] ?? "");
          if (id) incomingById.set(id, row);
        }
        const merged: Array<Record<string, unknown>> = [];
        const placed = new Set<string>();
        // الجديد الأول: صفوف مش في المخزّن.
        for (const row of incoming) {
          const id = String(row?.["id"] ?? "");
          if (!id) merged.push(row);
          else if (!storedIds.has(id) && !placed.has(id)) {
            merged.push(row);
            placed.add(id);
          }
        }
        // وبعدين المخزّن بترتيبه، وصفّه الجاي يكسب.
        for (const row of storedRows) {
          const id = String(row?.["id"] ?? "");
          if (!id) {
            merged.push(row);
            continue;
          }
          if (placed.has(id)) continue;
          merged.push(incomingById.get(id) ?? row);
          placed.add(id);
        }
        (snap[name] as { data?: unknown }).data = merged;
        noteMirrorEvent({ name, reason: "merge-shorter", before: onDevice, after: merged.length });
        keep.push(name);
        continue;
      }
      /**
       * **مفيش رفض بيضيّع صف** (٢٨ ديسمبر ٢٠٢٦): لو المخزَّن مش قايمة صفوف (شكل قديم أو صف واحد)،
       * بنسيب اللي على الجهاز زي ما هو ونكتب الجاي في سجل — الحالة دي مش «تقليص قايمة».
       */
      console.warn(`offline mirror: ${name} kept — ${next.length} < ${onDevice} and the stored copy is not a row list`);
      noteMirrorEvent({ name, reason: "shorter", before: onDevice, after: next.length });
      continue;
    }
    keep.push(name);
  }
  return keep;
}

/**
 * Writes these entries and nothing else, then keeps the parsed copy as the one this session reads.
 *
 * On a device with IndexedDB that is a few kilobytes per changed list and no serialisation at all.
 * Without it the copy is one string in localStorage, and only while it fits there.
 */
async function writeEntries(
  userId: string,
  snap: OfflineSnapshot,
  putNames: string[],
  removeNames: string[] = [],
  opts?: { allowShrink?: boolean },
): Promise<void> {
  // الاسترجاع بيكتب مستندات بالجملة: الكاش يتفرّغ قبل الكتابة.
  forgetInvoiceDocuments();
  const put = await namesAllowedToShrink(userId, snap, putNames, opts);
  if (!put.length && !removeNames.length) return;
  const db = await openDb();
  if (db) {
    await keepStoredLines(db, entryPrefix(userId), snap, put);
    const ok = await entriesPut(db, entryPrefix(userId), snap, put, removeNames);
    if (!ok) console.warn("offline mirror: the records were not written, the copy stays as it was");
  } else {
    /**
     * **ما بنكتبش نسخة مطابقة** (٢٦ ديسمبر ٢٠٢٦): مسار قراءة بس (تحميل أول، «الباقي بعد أول رسم»)
     * كان بيعيد كتابة النسخة كلها بنفس المحتوى. القياس في `offline-cache-speed` مسك ده: المخزن
     * اتغيّر والقراءة مالمستش حاجة. لو النص اللي خارج هو نفسه اللي متخزّن، مفيش كتابة.
     */
    const raw = serializeSnapshot(snap);
    const current = await readRawKey(userKey(userId)).catch(() => null);
    if (current !== raw) await writeRawKey(userKey(userId), raw);
  }
  snapshotCache = { uid: userId, marker: await storageMarker(userId), snap };
  touchSnapshotCache();
  /**
   * **الكتابة ما بتعملش «الباقي بعد أول رسم»** (٢٦ ديسمبر ٢٠٢٦): النداء ده كان جوه `writeEntries`،
   * فأي كتابة بتفتح قراءة كاملة تانية، والقراءة الكاملة بتضرب `setQueryData`، والاشتراك بيكتب تاني.
   * التستات مسكتها: مسار **قراءة بس** كان بيعيد كتابة النسخة، وقايمة اتغيّرت في الكاش رجعت للقديمة.
   * الباقي بعد أول رسم بيتبعت من مسار التحميل (`hydrateSnapshot`) بس.
   */
}

/**
 * One entry written on its own, so the copy the screen reads is the row the server just returned
 * instead of the one it had before the edit.
 */
/**
 * **«اتحفظ» معناها: الصف اتقرا بعد ما اتكتب** (٢٦ ديسمبر ٢٠٢٦، مينا: «بيقول حفظ ويرجع مش موجود»).
 *
 * الكتابة على المخزن غير متزامنة، واللي بيتقال للمستخدم لازم يكون عن اللي **اتكتب فعلًا**، مش عن
 * اللي كنا ناويين نكتبه. الدالة دي بتكتب، وتقرا الصف تاني، وتقارن المعرّف والوقت.
 */
export async function writeOfflineEntryVerified(
  userId: string,
  name: string,
  entry: OfflineEntry,
): Promise<boolean> {
  await writeOfflineEntry(userId, name, entry);
  const back = await readSavedEntryNamed<{ id?: string }>(userId, name).catch(() => undefined);
  if (!back) return false;
  const wroteId = (entry.data as { id?: string } | null)?.id;
  const backId = (back.data as { id?: string } | null)?.id;
  if (wroteId && backId !== wroteId) return false;
  /**
   * **التحقق بيقارن عدد البنود كمان** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد بعد تفكيك البرنامج المرجعي:
   * «التحقق بعد الكتابة = القراءة من القاعدة على طول»). قبل كده كان بيقارن `id` و`savedAt` بس —
   * ومستند بصفر بنود بيعدّي، وده بالظبط اللي خلّى فواتير تتحفظ «ناجحة» بلا بنود.
   */
  const wroteLines = (entry.data as { invoice_items?: unknown } | null | undefined)?.invoice_items;
  if (Array.isArray(wroteLines)) {
    const backLines = (back.data as { invoice_items?: unknown } | null | undefined)?.invoice_items;
    const backCount = Array.isArray(backLines) ? backLines.length : 0;
    if (backCount < wroteLines.length) return false;
  }
  return Number(back.savedAt) === Number(entry.savedAt);
}

export async function writeOfflineEntry(
  userId: string,
  name: string,
  entry: OfflineEntry,
  opts?: { allowShrink?: boolean },
): Promise<void> {
  if (!userId || !name) return;
  /**
   * **مفيش حذف من القاعدة بسبب كتابة قايمة** (٢٨ ديسمبر ٢٠٢٦، بوابة المراجعة: سندات مينا ٣,٩٢٣ ⇒ ٩).
   *
   * كان هنا فرع بيحسب الفرق بين القايمة القديمة والجديدة وبيسجّل `noteDbDelete` لكل معرّف اختفى.
   * المشكلة إن القايمة اللي بتتكتب مش دايمًا كاملة: قراءة لسه بتنزّل، أو نسخة لسه متحمّلتش، أو
   * قايمة مفلترة — وأي واحدة فيهم كانت بتسجّل حذف لسندات **موجودة ومسددة فعلًا**.
   *
   * القاعدة اللي بقت: **الحذف بس من طابور الحذف** (`deleteMarkedPayments` — اللي بيمسح سند المستخدم
   * طلبه بالمعرّف). الكتابة بتضيف وتحدّث، وما بتمسحش. السند اللي مش عايزينه يتشال من الشاشة، مش من
   * قاعدة الجهاز.
   */
  /**
   * **كتابة صف واحد ما بتقراش النسخة كلها** (٢٠ ديسمبر ٢٠٢٦، بعد ما الرقم على جهاز مينا طلع
   * ١٠٧٧ ميجا): الكتابة كانت بتقرا نسخة الجهاز كلها (آلاف السجلات: نسخة لكل فاتورة، نسخة لكل طرف)
   * عشان تضيف صف واحد في الذاكرة. مع التحميل الجزئي للبداية، النسخة اللي في الذاكرة بتبقى مش موجودة
   * كتير، فكل كتابة كانت بتعيد قراءة **كل** السجلات وتعيد بناءها — ده اللي ضاعف الذاكرة.
   *
   * دلوقتي: الصف بيتكتب لوحده (`writeOfflineEntryOnly`)، والنسخة اللي في الذاكرة بتتحدّث في
   * مكانها لو كانت موجودة.
   */
  await writeOfflineEntryOnly(userId, name, entry, opts);
  /**
   * **القاعدة بتتكتب مع الكاش** (٢٧ ديسمبر ٢٧ ٢٠٢٦): الأرصدة بقت من قاعدة الجهاز بـSQL، فلو الصف
   * اتكتب في الكاش بس، الرقم على الشاشة بيفضل قديم لحد إعادة فتح البرنامج. البلاغ ده بلا أي اعتماديات
   * (شوف `db-write-through`) عشان ما يعملش دورة بين الكاش والقاعدة.
   */
  noteDbWrite(userId, name, entry?.data);
}

/**
 * **صف واحد بالاسم، للمستخدم اللي بنطلبه** (٢٠ ديسمبر ٢٠٢٦).
 *
 * `readOfflineEntry` بتحاول تقرا الصف من المخزن، ولو ما لقيتهوش (أو ما عرفتش مين المستخدم من
 * التخزين في اللحظة دي) بترجع تقرا **النسخة كلها**. على جهاز مينا النسخة آلاف الصفوف، فحفظ سند
 * واحد كان بيقف **٢٢ ثانية** في القياس (١٠٧٣٢ صف فاتورة + ٣٣٠٠ سند).
 *
 * دي قراءة صف واحد بالمعرّف اللي معانا: مفيش رجوع للنسخة كلها، ومفيش تخمين للمستخدم.
 *
 * الاسم `readSavedEntryNamed` مش `readOfflineEntryNamed` عن قصد: أي حاجة بتدوّر على
 * `readOfflineEntry` بالنص كانت هتلاقي الدالة دي الأول (الملف بيتقرا نص)، فيبان كأن
 * `readOfflineEntry` نفسها اتغيّرت وهي زي ما هي.
 */
export async function readSavedEntryNamed<T = unknown>(
  userId: string,
  name: string,
): Promise<{ data: T; savedAt: number } | undefined> {
  if (!userId || !name) return undefined;
  if (wiping) await wiping;
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    const entry = snap[name];
    return entry ? { data: entry.data as T, savedAt: entry.savedAt } : undefined;
  }
  const entry = await entryGet(db, entryPrefix(userId) + name);
  return entry ? { data: entry.data as T, savedAt: entry.savedAt } : undefined;
}

/**
 * **صف واحد بيتكتب لوحده، من غير قراءة النسخة كلها** (٢٠ ديسمبر ٢٠٢٦).
 *
 * `writeOfflineEntry` بتقرا النسخة كلها الأول عشان تضيف الصف في الذاكرة كمان. على جهاز مينا النسخة
 * مش قايمة واحدة: صف لكل فاتورة (`invoice:<id>`) وصف لكل طرف — آلاف الصفوف. قراءتها كلها لحفظ
 * **سند واحد** وقفت شاشة السند على «...» **٥.٦ ثانية** (مقيسة على شكل نسخته: ١٠٧٣٢ فاتورة +
 * ٣٣٠٠ سند).
 *
 * الكتابة هنا بتلمس الصف المطلوب بس، والنسخة اللي في الذاكرة بتتحدّث في مكانها لو كانت موجودة
 * (ما بتتمسحش، عشان ما نرجعش نقراها كلها في أول شاشة بعد كده).
 */
export async function writeOfflineEntryOnly(
  userId: string,
  name: string,
  entry: OfflineEntry,
  opts?: { allowShrink?: boolean },
): Promise<void> {
  if (!userId || !name) return;
  // نفس الحماية اللي في `writeEntries`: ميرور البنود ما ينقصش من هنا كمان.
  if (!(await namesAllowedToShrink(userId, { [name]: entry } as OfflineSnapshot, [name], opts)).length) return;
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    snap[name] = entry;
    await writeEntries(userId, snap, [name]);
    return;
  }
  const guarded = await withStoredLines(db, entryPrefix(userId), name, entry);
  const ok = await entriesPut(db, entryPrefix(userId), { [name]: guarded } as OfflineSnapshot, [name]);
  if (!ok) {
    /**
     * **الفشل بيتسجل، مش بيروح في `console.warn`** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد). ده المكان الوحيد
     * اللي كتابة صف بتختفي فيه بالسكات: `entriesPut` بترجّع `false` لما المعاملة تفشل (تخزين اتملى،
     * أو `onabort`)، واللي بينادي (`rememberLocalInvoice`) كان بيفتكره نجاح. القياس على فاتورة
     * 16729: الطابور اتفضّى والمستند عمره ما اتكتب.
     *
     * الحدث بيتكتب في `mirror-log-v1` — اللي بقى بيتصدّر في النسخة الاحتياطية — فأول فشل على جهاز
     * مينا يبان بالاسم والسبب.
     */
    console.warn("offline mirror: the record was not written, the copy stays as it was");
    noteMirrorEvent({ name, reason: "threw", detail: lastEntriesPutError ?? "entriesPut=false" });
    return;
  }
  if (name.startsWith("invoice:")) forgetInvoiceDocuments();
  /**
   * **مرآة صف واحد في المخزن الجديد** (٢٨ ديسمبر ٢٠٢٦، المرحلة ٢): نفس الصف اللي اتكتب هنا بيتنسخ
   * بمعرّفه هناك. القراءة لسه من هنا، فالسلوك ما اتغيّرش — والمرحلة ٣ بتحوّل القراءة.
   * الفشل هنا **ما بيفشّلش الحفظ**: المصدر لسه القديم.
   */
  void import("./store/mirror")
    .then((m) => m.mirrorEntry(name, (guarded as { data?: unknown } | undefined)?.data))
    .catch(() => undefined);
  if (snapshotCache && snapshotCache.uid === userId) snapshotCache.snap[name] = guarded;
  const marker = await storageMarker(userId);
  if (snapshotCache && snapshotCache.uid === userId) snapshotCache = { ...snapshotCache, marker };
}

/**
 * **كتابة صفوف كتير مرة واحدة** (٢٨ ديسمبر ٢٠٢٦): الاسترجاع بيكتب صف مستند لكل فاتورة في الملف
 * (١٠٬٨٣١ صف). صف صف = ١٠٬٨٣١ معاملة على IndexedDB، والموبايل يقعد دقايق. هنا الصفوف بتتكتب في
 * دفعات، بنفس حماية «ما ينقصش» اللي في الكتابة الواحدة.
 *
 * `allowShrink` مقصود للاسترجاع: الاستبدال بيشيل بنود مكررة، فالقايمة بتنقص عن اللي على الجهاز
 * **بالقصد** — وده بيتسجّل في سجل المرايا (`allowed-shrink`)، مش بيعدّي في السكوت.
 */
export async function writeOfflineEntriesBulk(
  userId: string,
  entries: Record<string, OfflineEntry>,
  opts?: { allowShrink?: boolean },
): Promise<string[]> {
  const names = Object.keys(entries);
  if (!userId || names.length === 0) return [];
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    for (const name of names) snap[name] = entries[name];
    await writeEntries(userId, snap, names, [], opts);
    return names;
  }
  const allowed = await namesAllowedToShrink(userId, entries as OfflineSnapshot, names, opts);
  if (allowed.length === 0) return [];
  const guarded: OfflineSnapshot = {};
  for (const name of allowed) guarded[name] = await withStoredLines(db, entryPrefix(userId), name, entries[name] as OfflineEntry);
  const ok = await entriesPut(db, entryPrefix(userId), guarded, allowed);
  if (!ok) {
    console.warn("offline mirror: the records were not written, the copy stays as it was");
    noteMirrorEvent({ name: `${allowed.length} records`, reason: "threw", detail: `bulk ${lastEntriesPutError ?? "entriesPut=false"}` });
    return [];
  }
  forgetInvoiceDocuments();
  if (snapshotCache && snapshotCache.uid === userId) {
    for (const name of allowed) snapshotCache.snap[name] = guarded[name];
    snapshotCache = { ...snapshotCache, marker: await storageMarker(userId) };
  }
  return allowed;
}

/**
 * **صفوف المستندات القديمة بتتشال بالمعرّف** (٢٨ ديسمبر ٢٠٢٦).
 *
 * صف المستند (`invoice:<id>`) بيتكتب في وقت الحفظ، فالصفوف اللي على الجهاز من قبل الاسترجاع
 * شايلة قيم وبنود قديمة — والقارئ اللي بيفضّل الصفوف (`useDeviceInvoiceLines`) بيقراها قبل القايمة.
 * الفواتير اللي الملف شايلها بياخدوا صفوف جديدة، وصفوفهم القديمة لازم تختفي — **في أي نطاق**، لأن
 * `invoiceItemsFromDocuments` بتقرا من كل النطاقات تحت المستخدم.
 *
 * اللي بيتشال بس اللي معرّفه في `ids`: فاتورة على الجهاز الملف مش شايلها بتفضل بصفها وبنودها.
 */
export async function removeInvoiceDocumentsFor(userId: string, ids: Set<string>): Promise<number> {
  if (!userId || ids.size === 0) return 0;
  const idFromKey = (key: string): string => {
    const at = key.indexOf("|invoice:");
    return at >= 0 ? key.slice(at + "|invoice:".length) : "";
  };
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    const names = Object.keys(snap).filter((name) => name.startsWith("invoice:") && ids.has(name.slice("invoice:".length)));
    if (names.length === 0) return 0;
    await writeEntries(userId, snap, [], names);
    forgetInvoiceDocuments();
    return names.length;
  }
  const base = `ocache-v2:u:${userId}:`;
  const end = `${base}\uffff`;
  const doomed: string[] = [];
  let after: string | null = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const range = after ? IDBKeyRange.bound(after, end, true, false) : IDBKeyRange.bound(base, end, false, false);
    /**
     * **المفاتيح بس، من غير قراءة القيم** (٢٨ ديسمبر ٢٠٢٦): `readEntryBatch` بترجّع القيم كمان،
     * وقراءة قيم كل صفوف المستندات (ببنودها) كانت سبب قفلة الاسترجاع (OOM). هنا محتاجين المفاتيح
     * عشان نمسح — مش محتوى الصفوف.
     */
    const keys = await readKeysBatch(db, range);
    if (keys === null || keys.length === 0) break;
    keys.forEach((key) => {
      const text = String(key);
      const id = idFromKey(text);
      if (id && ids.has(id)) doomed.push(text);
    });
    const lastKey = keys[keys.length - 1];
    if (lastKey === undefined || keys.length < READ_BATCH_ROWS) break;
    after = String(lastKey);
  }
  if (doomed.length === 0) return 0;
  let removed = 0;
  for (let i = 0; i < doomed.length; i += READ_BATCH_ROWS) {
    const chunk = doomed.slice(i, i + READ_BATCH_ROWS);
    const ok = await deleteRawKeys(db, chunk);
    if (ok) removed += chunk.length;
  }
  forgetInvoiceDocuments();
  return removed;
}

/**
 * **مسح بالبادئة عبر النطاقات** (٢٨ ديسمبر ٢٠٢٦، مقاس: كشف محمود عليان ١٢٣٬٣٧٨٫٠٠ بدل ١٢٤٬٤٦٢٫٣٦
 * بعد استرجاع صحّح السند نفسه). الكاشات المشتقة مش أسماء واحدة: `party_payments:<id>` لكل طرف،
 * `party_invoices:<id>`، `invoices:<scope>` … فمسح الاسم المجرد ما بيلمسهاش، والشاشة تفضل تقرا
 * رقم قديم. الدالة دي بتمسح **كل** مفتاح تحت المستخدم بيبدأ بالبادئة، في أي نطاق.
 */
export async function removeOfflineEntriesByPrefix(userId: string, prefixes: string[]): Promise<number> {
  if (!userId || prefixes.length === 0) return 0;
  const wanted = prefixes.filter(Boolean);
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    const names = Object.keys(snap).filter((name) => wanted.some((p) => name.startsWith(p)));
    if (names.length === 0) return 0;
    await writeEntries(userId, snap, [], names);
    forgetInvoiceDocuments();
    return names.length;
  }
  const base = `ocache-v2:u:${userId}:`;
  const end = `${base}\uffff`;
  const doomed: string[] = [];
  let after: string | null = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const range = after ? IDBKeyRange.bound(after, end, true, false) : IDBKeyRange.bound(base, end, false, false);
    const keys = await readKeysBatch(db, range);
    if (keys === null || keys.length === 0) break;
    for (const key of keys) {
      const name = key.slice(key.indexOf("|") + 1);
      if (wanted.some((p) => name.startsWith(p))) doomed.push(key);
    }
    const lastKey = keys[keys.length - 1];
    if (lastKey === undefined || keys.length < READ_BATCH_ROWS) break;
    after = String(lastKey);
  }
  if (doomed.length === 0) return 0;
  let removed = 0;
  for (let i = 0; i < doomed.length; i += READ_BATCH_ROWS) {
    const chunk = doomed.slice(i, i + READ_BATCH_ROWS);
    if (await deleteRawKeys(db, chunk)) removed += chunk.length;
  }
  forgetInvoiceDocuments();
  return removed;
}

/** مفاتيح دفعة واحدة، بلا قيمها — للمسح اللي محتاج يعرف الأسماء بس. */
async function readKeysBatch(db: IDBDatabase, range: IDBKeyRange): Promise<string[] | null> {
  return new Promise<string[] | null>((resolve) => {
    try {
      const tx = db.transaction([DB_ENTRIES], "readonly");
      const req = tx.objectStore(DB_ENTRIES).getAllKeys(range, READ_BATCH_ROWS);
      tx.oncomplete = () => resolve(((req.result ?? []) as IDBValidKey[]).map((k) => String(k)));
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** حذف مفاتيح كاملة (بالنطاق) — للحذف اللي بيعبر نطاقات تحت نفس المستخدم. */
async function deleteRawKeys(db: IDBDatabase, keys: string[]): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction([DB_ENTRIES], "readwrite");
      const store = tx.objectStore(DB_ENTRIES);
      for (const key of keys) store.delete(key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

export async function removeOfflineEntry(userId: string, name: string): Promise<boolean> {
  if (!userId || !name) return false;
  const db = await openDb();
  if (!db) {
    const snap = await read(userId);
    if (!(name in snap)) return true;
    delete snap[name];
    await writeEntries(userId, snap, [], [name]);
    return true;
  }
  const ok = await entriesPut(db, entryPrefix(userId), {} as OfflineSnapshot, [], [name]);
  if (snapshotCache && snapshotCache.uid === userId) {
    delete snapshotCache.snap[name];
    snapshotCache = { ...snapshotCache, marker: await storageMarker(userId) };
  }
  // نفس السبب: الحذف لازم يوصل للقاعدة في نفس اللحظة.
  if (ok) noteDbDelete(userId, name);
  return ok;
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

/**
 * What identifies the copy on the device right now, and how to know it cheaply.
 *
 * A copy kept in localStorage is read in one cheap call, so its own size identifies it. The records
 * are never read just to check them: the stamp beside them is a few bytes.
 */
async function storageMarker(userId: string): Promise<string> {
  const db = await openDb();
  if (db) return `r:${await metaStamp(db, entryPrefix(userId))}`;
  try {
    const text = localStore()?.getItem(userKey(userId));
    if (text != null) return `l:${text.length}`;
  } catch {
    /* storage disabled */
  }
  return "l:";
}

/**
 * The copy on the device, parsed once per session instead of once per list.
 *
 * Every screen asks for its lists when it opens, and every answer used to parse the whole copy -
 * 5.7 MB of JSON on his account - so one move between screens parsed it twenty times and blocked
 * the main thread for hundreds of milliseconds on a phone. The parsed copy is kept until the copy
 * is written again, and the lists it hands out keep their identity, so a screen that only re-reads
 * what the device already had does no work at all.
 */
let snapshotCache: { uid: string; marker: string; snap: OfflineSnapshot } | null = null;
/**
 * **الكاش البارس بيتفكّ بعد سكون** (٢٨ ديسمبر ٢٠٢٦، قياس الذاكرة على تليفون مينا: الرئيسية ٦٨٫٣
 * ميجا · الأصناف ٥٩٫٦ · التقارير ٦٣٫٥ بعد ما تستقر — والسقف اللي حدده ٥٠). الكاش ده بيمسك **نسخة
 * كاملة** من كل القوايم في الرام (٥٤ ألف بند + ١٠ آلاف فاتورة) طول الجلسة، وكل شاشة بتلمسه فبيفضل.
 * القراءة من IndexedDB صف صف مش محتاجة النسخة كلها، فالكاش بيتفكّ بعد ٦٠ ثانية من غير استخدام،
 * والقراءة الجاية بتبنيه تاني لو احتاجته.
 */
const SNAPSHOT_IDLE_MS = 60_000;
let snapshotIdleTimer: ReturnType<typeof setTimeout> | null = null;
function touchSnapshotCache(): void {
  if (typeof setTimeout !== "function") return;
  if (snapshotIdleTimer) clearTimeout(snapshotIdleTimer);
  snapshotIdleTimer = setTimeout(() => {
    snapshotCache = null;
    invoiceDocsCache = null;
    snapshotIdleTimer = null;
  }, SNAPSHOT_IDLE_MS);
  // لا يمنع خروج التطبيق من الإغلاق على الموبايل.
  (snapshotIdleTimer as unknown as { unref?: () => void })?.unref?.();
}

/** A wipe that was started and not finished yet: no read may see the records half-deleted. */
let wiping: Promise<void> | null = null;

/**
 * Every entry of the copy, from the records.
 *
 * A copy written by an older version is one JSON blob: it is split into records once, and dropped
 * only after they are all in. A phone that has been offline since before the change must not come
 * up with nothing because the shape moved under it.
 */
async function loadSnapshot(userId: string): Promise<OfflineSnapshot> {
  const db = await openDb();
  if (db) {
    const stored = await entriesRead(db, entryPrefix(userId));
    if (stored) return stored;
    const legacy = await readRaw(userId);
    if (!legacy) return {};
    const snap = parseSnapshot(legacy);
    const names = Object.keys(snap);
    if (names.length > 0 && (await entriesPut(db, entryPrefix(userId), snap, names))) {
      await blobDelete(db, userKey(userId));
    }
    return snap;
  }
  try {
    return parseSnapshot(localStore()?.getItem(userKey(userId)) ?? null);
  } catch {
    return {};
  }
}

/**
 * **عدّاد قراءات النسخة الكاملة** (٢٧ ديسمبر ٢٠٢٦): `read(uid)` بتحمّل **كل** مستندات الجهاز في
 * الذاكرة. فتح فاتورة واحدة المفروض ما يمرّش من هنا خالص — والعدّاد ده بيخلي الحارس في التست
 * يقيس السلوك مش النص.
 */
let snapshotReads = 0;
export function snapshotReadsForTests(): number {
  return snapshotReads;
}

async function read(userId: string | null): Promise<OfflineSnapshot> {
  if (!userId) return {};
  snapshotReads += 1;
  if (wiping) await wiping;
  const marker = await storageMarker(userId);
  if (snapshotCache && snapshotCache.uid === userId && snapshotCache.marker === marker) {
    // قراءة من الكاش = استخدام: السكون يتصفّر، والكاش يتفكّ بعد ٦٠ ثانية من غير قراءة.
    touchSnapshotCache();
    return snapshotCache.snap;
  }
  const snap = await loadSnapshot(userId);
  // The marker is taken after the read: reading can migrate an older copy into place.
  snapshotCache = { uid: userId, marker: await storageMarker(userId), snap };
  return snap;
}

/* ---- public API ---- */

/** Storage keys of the mirror. Exported for tests and for wiping the mirror on sign-out. */
export const offlineStorageKey = (userId: string) => userKey(userId);
export const offlineLastUserStorageKey = () => LAST_KEY;

/** The copy to merge into, so a flush merges instead of rebuilding it. */
async function currentSnapshot(userId: string): Promise<OfflineSnapshot> {
  return { ...(await read(userId)) };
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

/**
 * **الختم في الوضع المحلي ثابت، مش `null`** (٢٨ ديسمبر ٢٠٢٦، مينا: فاتورة محفوظة على الجهاز بتفتح
 * أونلاين وبتقول «محتاجة نت» أوفلاين).
 *
 * في الوضع المحلي مفيش سيرفر يجيب منه نسخة بيانات، فالكود كان بيسيب الختم `null`. و`linesScopeKey`
 * بترجّع `null` لما الختم مش موجود، و`readLinesMirror` بترجّع `undefined` على طول — يعني **ميرور
 * البنود مستحيل يتقري ولا يتكتب في الوضع المحلي**، وأي فاتورة من غير مفتاح `invoice:<id>` بتقول
 * «مش متحمّلة على الموبايل» للأبد. الختم الثابت ده بيعرّف النطاق من غير ما يدّعي إنه جه من سيرفر.
 */
export const LOCAL_DATA_EPOCH = "local";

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
  /**
   * **الوضع المحلي: مفيش نسخة بيانات على سيرفر تختلف عن اللي على الجهاز** (٢٨ ديسمبر ٢٠٢٦). في
   * الوضع ده الجهاز هو الحقيقة، فأي مقارنة بختم ما ينفعش ترمي نسخته ولا تعلّمها «من شركة تانية».
   */
  if (isLocalOnly()) return false;
  // No epoch read this start (no connection): there is nothing to compare against, so the copy is
  // kept and shown as a copy, exactly as before.
  if (!epoch) return false;
  // A copy with NO stamp is not a copy from "the same epoch". It was written before this device ever
  // recorded an epoch - which means under data the company has since replaced. Reading absent as
  // "unknown, so keep it" is what let the pre-import copy survive the one start that could have
  // thrown it away, and then get stamped with the new epoch and live on as current.
  return storedDataEpoch(userId) !== epoch;
}

/**
 * Records the epoch the device's copy is on, without touching the copy itself.
 *
 * Used when the copy was already put on the screen before the check and the check agreed: the stamp
 * still has to be written, or the next start compares against an older one and throws a good copy
 * away - and a device that discards once keeps discarding every start.
 */
export function stampCopyEpoch(userId: string, epoch: string | null): void {
  stampEpoch(userId, epoch);
}

/**
 * هل نسخة الجهاز كانت من نسخة بيانات تانية في أول التشغيل ده؟
 *
 * الصفوف بتفضل على الجهاز (عشان الشاشة تفتح أوفلاين)، بس عدّاد السيرفر لوحده ما يبقاش دليل كفاية
 * إنها هي نفس البيانات: صف اتمسح وصف تاني اتضاف بيخلّي العدّاد زي ما هو. في الحالة دي الأرقام
 * بتفضل «غير متاح» لحد ما التنزيل الجديد يخلص.
 */
let staleFromOtherEpoch = false;
export function copyWasStaleAtStart(): boolean {
  return staleFromOtherEpoch;
}

/**
 * **مسح صفوف المرآة القديمة** (٢٦ ديسمبر ٢٠٢٦): `doc_counts` كان بيتحفظ على الأجهزة من قبل، والصف
 * المتجمّد بيفضل في التخزين وبيتقري كأنه قيمة. بيتشال مرة واحدة مع كل بداية — رخيص، والمفتاح بس.
 */
/**
 * بترجّع `true` لو نضّفت فعلًا، و`false` لو الختم خلّاها تتخطى — عشان سطر التتبّع ما يتكتبش وهو
 * بيتخطى (كان بيطلع «تنضيف المداخل ٣ مللي» في كل فتح، واللي بيقرا التراس يفتكره شغل).
 */
async function purgeNotMirrored(userId: string): Promise<boolean> {
  /**
   * **التنضيف بيتعمل مرة لكل بناء، مش كل فتح** (٢٨ ديسمبر ٢٠٢٦، قياس ×8: «تنضيف المداخل» ٦٥١ مللي).
   *
   * اللي بيتشال قايمة واحدة (`doc_counts`، صف كتبته نسخة قديمة من البرنامج) — بس عشان نلاقيها
   * بنقرا **كل مفاتيح المستخدم** من IndexedDB (فاتورة ورا فاتورة: ~١١ ألف مفتاح عند مينا) وبنلف على
   * كل مفاتيح localStorage. وده بيحصل مع **كل** فتح، على كل شاشة، والنتيجة إن مفيش حاجة تتشال.
   *
   * الختم بيربط التنضيف بالبناء اللي عمله: أول فتح بعد التحديث ينضّف مرة، وبعدها يرجع فورًا. ولو
   * البناء مش معروف (مفيش رقم كوميت) بننضّف كل مرة زي الأول — التنضيف ما يتقفّلش على جهاز مش
   * عارفين إحنا فيه أنهي نسخة.
   */
  const build = buildInfo().commit || "";
  const stamp = `mirror-purged:v1:${userId}`;
  if (build) {
    try {
      if (localStorage.getItem(stamp) === build) return false;
    } catch {
      /* مخزن مقفول: ننضّف زي الأول */
    }
  }
  const db = await openDb().catch(() => null);
  if (!db) return false;
  const prefix = entryPrefix(userId);
  const keys = await entryKeys(db, prefix).catch(() => [] as string[]);
  const doomed = keys.filter((k) => {
    const name = k.slice(prefix.length);
    const base = name.includes("|") ? name.slice(name.lastIndexOf("|") + 1) : name;
    return NOT_MIRRORED.includes(base);
  });
  for (const k of doomed) {
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(DB_ENTRIES, "readwrite");
        tx.objectStore(DB_ENTRIES).delete(k);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }
  const ls = localStore();
  if (ls) {
    for (const k of Object.keys(ls)) {
      const base = k.includes("|") ? k.slice(k.lastIndexOf("|") + 1) : k;
      if (NOT_MIRRORED.includes(base)) {
        try {
          ls.removeItem(k);
        } catch {
          /* ignore */
        }
      }
    }
  }
  if (build) {
    try {
      localStorage.setItem(stamp, build);
    } catch {
      /* مش مشكلة: هيتنضّف تاني المرة الجاية */
    }
  }
  return true;
}

export async function hydrateOfflineCache(
  qc: QueryClient,
  userId: string,
  /** The server's epoch, when it could be read this start. */
  epoch: string | null = null,
): Promise<void> {
  if (copyIsFromAnotherEpoch(userId, epoch)) {
    // البيانات اتغيّرت (استيراد أو مسح)، فالنسخة اللي على الجهاز مش نسخة الشركة الحالية. بنسيبها
    // على الجهاز ومابنمسحهاش: صفوفها بتفضل تتقرا أوفلاين، والأرقام منها ممنوعة أصلاً (علامة
    // الاكتمال مربوطة بنسخة البيانات، فأي نسخة قديمة ما بتمررش). اللي بيتمسح هو الثقة مش البيانات.
    //
    // قبل كده كانت بتتمسح كلها: جهاز مينا بعد ما الـepoch اتغيّر الساعة 01:36 بقى مفيهوش لا
    // موردين ولا فواتير، وطلب تنزيل 10,695 فاتورة على شبكة الموبايل — وده اللي كان بيخلّي كل
    // الأرصدة «غير متاح» والقوايم «لسه مش متحمّلة».
    staleFromOtherEpoch = true;
    await markAllOfflineStale(userId);
    stampEpoch(userId, epoch);
    return;
  }
  staleFromOtherEpoch = false;
  const tStart = traceNow();
  // سطر التتبّع بيتكتب بس لما التنضيف يشتغل فعلًا، مش وهو بيتخطى بالختم.
  const purged = await purgeNotMirrored(userId).catch(() => false);
  if (purged) traceSince("تنضيف المداخل", tStart);
  await hydrateSnapshot(qc, userId);
  traceSince("تحميل نسخة الجهاز", tStart);
  stampEpoch(userId, epoch);
}

/** Every entry name this user has on the device, without reading any of their values. */
async function entryKeys(db: IDBDatabase, prefix: string): Promise<string[]> {
  return boundedRead(new Promise<string[]>((resolve) => {
    try {
      const tx = db.transaction(DB_ENTRIES, "readonly");
      const req = tx.objectStore(DB_ENTRIES).getAllKeys(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      req.onsuccess = () => resolve(((req.result ?? []) as IDBValidKey[]).map((k) => String(k)));
      req.onerror = () => resolve([]);
      tx.onabort = () => resolve([]);
    } catch {
      resolve([]);
    }
  }), [], "keys");
}

/**
 * **قايمة الفواتير بتدخل الكاش برؤوس بس** (٢٨ ديسمبر ٢٠٢٦ — المرحلة ٢).
 *
 * القياس: ١٠٬٨٣١ مستند في القايمة، كل واحد جواه سطوره = ٥٣٬٣٢٨ سطر ≈ ٣٦ ميجا في الرام، على شاشة
 * بتعرض ٦ صفوف. **التخزين ما بيتلمسش**: الملف المحفوظ زي ما هو، والنسخة الاحتياطية بتقرا منه
 * (`backup.ts` → `readAll` → `readOfflineEntry`)، فالبنود اللي في الملف ما بتنقصش.
 *
 * اللي محتاج السطور بيقراها بنفسه: شاشة الفاتورة من مفتاح `invoice:<id>` (المرحلة ١)، التقارير
 * وبحث الأصناف من `invoicesWithLinesSinceQuery`، تدقيق الأرصدة من ميرور `invoice_items`.
 */
function stripListLines(name: string, data: unknown): unknown {
  if (name !== "invoices" || !Array.isArray(data)) return data;
  let touched = 0;
  const out = (data as Array<Record<string, unknown>>).map((row) => {
    if (!row || !Array.isArray(row["invoice_items"]) || (row["invoice_items"] as unknown[]).length === 0) return row;
    touched += 1;
    const { invoice_items: _lines, ...head } = row;
    return head;
  });
  /**
   * عدّاد في التراس: كام صف كان معاه سطور وكام صف اتشال منه — عشان نعرف إن الشرط بيتحقق فعلًا.
   * **التتبّع ما ينفعش يكسر الشيل** (٢٨ ديسمبر ٢٠٢٦: `traceOn` مش موجودة رمت ReferenceError،
   * والشيل ما اشتغلش خالص خمس كوميتات والرقم ما اتحركش). أي فشل هنا بيتطبع وبيتكمّل.
   */
  try {
    if (openTraceEnabled()) traceOpen(`strip:${name}`, `${touched}/${(data as unknown[]).length} صف اتشال منه`);
  } catch (e) {
    console.warn("[strip-list-lines] trace failed", e);
  }
  return touched ? out : data;
}

/** نفس الشيل، متاحة لمسارات القراءة اللي بتحط الفواتير في الكاش بنفسها. */
export function stripInvoiceLines<T>(rows: T): T {
  return stripListLines("invoices", rows) as T;
}

/** One saved entry into the cache, under the key its screen asks for. */
function hydrateEntry(qc: QueryClient, name: string, entry: OfflineEntry, force = false): void {
  // A list keyed with a parameter is restored under the key the screen asks for, not the name
  // it is stored under.
  // A copy a change already outran is restored as old, whatever the clock says: the row on it is
  // the row from before the receipt, and a screen that believed it was fresh showed that number
  // as if nothing had happened.
  const updatedAt = entry.staleAt ? 0 : entry.savedAt;
  const key = entry.queryKey ?? (isMirrored(name) ? [name] : null);
  if (!key) return;
  // صف محفوظ من قبل لقايمة مش بتتحفظ: ما بيتحطش في الكاش، بيتشال (شوف NOT_MIRRORED).
  if (NOT_MIRRORED.includes(String(key[0]))) return;
  /**
   * **اللي على الشاشة أصلاً ما بيتحطش تاني** (٢٤ ديسمبر ٢٠٢٦، قياس التنقل).
   *
   * `hydrateOfflineCache` بتتنادى من `beforeLoad` بتاع الشل، وده بيعيد التنفيذ مع **كل تنقلة**.
   * فكان كل انتقال بين شاشتين بيعيد حقن القوايم كلها في كاش الاستعلامات: مرجع جديد لكل قايمة،
   * وكل `useMemo` تحتها بيتحسب من الأول (أرصدة، مخزون، فواتير) — ده ٣١٦–٥٧٢ مللي للدوسة الواحدة
   * في القياس، وlong tasks لحد ٤٤٨ مللي.
   *
   * الحقن وظيفته يملأ الفاضي مش يكتب فوق اللي موجود: لو الكاش عنده قيمة للقايمة دي، الشاشة
   * شايفاها بالفعل، ومفيش داعي نبدّلها بنسخة أقدم من الجهاز.
   */
  if (!force && qc.getQueryData(key) !== undefined) return;
  qc.setQueryData(key, stripListLines(String(key[0]), entry.data), { updatedAt });
}

/**
 * The saved copy into the cache, one record at a time, handing the screen the floor between them.
 *
 * Reading the whole copy in one go deserialized every list on the phone in a single task — the
 * invoice history, the lines, the receipts — before the first screen could draw. That was the
 * ~1.4 seconds every screen paid before it started its own work (Mena, 16 December 2026: «البرنامج
 * تقيل وهو شغال بيه»). The same records are read now, one at a time, with a turn for the browser
 * between each: the first paint happens while the rest of the copy is still coming in.
 */
/** القوايم اللي **مش** بتتحمّل مع البداية: بتتقرا وقت الحاجة من التخزين. */
export const LAZY_AT_START = ["invoice_items", "payments", "lines"] as const;

/**
 * بيحمّل مع البداية القوايم الصغيرة بس. بيرجّع خريطة السجلات اللي اتحمّلت (عشان كاش النسخة يفضل
 * شغال للقراءات اللي بعدها)، أو null لو مفيش حاجة محفوظة.
 */
/**
 * **سقوف أول رسم** (٢٦ ديسمبر ٢٠٢٦): القوايم الكبيرة بس. الصغيرة (إعدادات، فريق، أصناف، عملاء)
 * بتتحمّل كاملة — هي أساس أي رقم على الرئيسية.
 */
/**
 * **القايمة اللي حطّيناها مقطوعة، بالمرجع** (٢٦ ديسمبر ٢٠٢٦): «الباقي بعد أول رسم» بيمشي بعد شوية
 * على الـevent loop، ولو الشاشة غيّرت القايمة في الوقت ده (حفظ، تعديل، قراءة جديدة) لازم **ما
 * يكتبش فوقها**. بنقارن المرجع: نفس المصفوفة اللي حطّيناها = مفيش حد لمسها، فبنكمّلها. أي حاجة تانية
 * = القايمة اتغيّرت، والباقي بيستنى قراءة تانية.
 */
const cappedFirstPaint = new Map<string, unknown[]>();

const FIRST_PAINT_ROWS: Record<string, number> = {
  invoices: 500,
  invoices_full: 500,
  invoices_page: 500,
  invoices_recent: 500,
  payments: 200,
  party_payments: 200,
};

/**
 * **الباقي بعد أول رسم** (٢٦ ديسمبر ٢٠٢٦): نفس القراءة بلا سقف، بعد ما الشاشة تكون ظهرت. بتستبدل
 * القايمة المقطوعة بالكاملة وتشيل علامة «مش كاملة»، فالأرقام تتكمّل من غير ما الشاشة تقف.
 */
async function hydrateRestAfterPaint(qc: QueryClient, userId: string): Promise<void> {
  const db = await openDb().catch(() => null);
  if (!db) {
    // نفس المسار الاحتياطي: النسخة المفردة، بتتحمّل كاملة بعد أول رسم.
    const snap = await read(userId).catch(() => ({}) as OfflineSnapshot);
    for (const [key, entry] of Object.entries(snap)) {
      if (!entry) continue;
      if (!stillCapped(qc, key)) continue;
      hydrateEntry(qc, key, entry, true);
      clearNotLoaded(key);
      cappedFirstPaint.delete(key);
    }
    return;
  }
  const prefix = entryPrefix(userId);
  const lazy = new Set<string>(LAZY_AT_START as readonly string[]);
  for (const name of OFFLINE_KEYS) {
    if (lazy.has(name) || NOT_MIRRORED.includes(name)) continue;
    if (!stillCapped(qc, name)) continue;
    /**
     * **ما نكمّلش قايمة مفيش شاشة بتقراها** (٣٠ ديسمبر ٢٠٢٦، قياس البوابة على الرئيسية: 54.1 ميجا
     * لحظة الرسم ⇒ 93.7 بعد ٣٠ ثانية ⇒ 117.0 بعد ٩٠، كله بعد `collectGarbage` — يعني محجوز مش
     * لحظي). السبب: التكميل كان بيمشي على **كل** القوايم المقطوعة ويحطّ النسخة الكاملة في كاش
     * الاستعلامات بعد الرسم، من غير ما حد طالبها — ١٠٬٨٣٢ فاتورة + السندات تفضل ماسكة الذاكرة على
     * شاشة مالهاش فيها حاجة.
     *
     * القاعدة: التكميل لما **فيه مستمع** على القايمة (شاشة مفتوحة). الشاشة اللي تتفتح بعد كده
     * بتبعت قراءتها بنفسها وبتاخد البيانات من الجهاز زي الأول — نفس الأرقام، بس مش محجوزة على الفاضي.
     */
    if (!hasListener(qc, name)) continue;
    const entry = await entryGet(db, prefix + name).catch(() => null);
    if (!entry) continue;
    hydrateEntry(qc, name, entry, true);
    clearNotLoaded(name);
    cappedFirstPaint.delete(name);
  }
}

/** فيه شاشة مفتوحة بتقرا القايمة دي دلوقتي؟ (مستمع على كاش الاستعلامات) */
function hasListener(qc: QueryClient, name: string): boolean {
  try {
    const found = qc.getQueryCache().find({ queryKey: [name] });
    return !!found && found.getObserversCount() > 0;
  } catch {
    // أي غلط هنا معناه «مش عارف» — والأصل إننا نكمّل زي الأول بدل ما نكسر الأرقام.
    return true;
  }
}

/**
 * القايمة اللي في الكاش لسه هي نفس المصفوفة المقطوعة اللي حطّيناها؟ لو أي حد غيّرها (حفظ/تعديل/قراءة
 * جديدة) الإجابة لأ، والباقي ما بيلمسهاش.
 */
function stillCapped(qc: QueryClient, name: string): boolean {
  const capped = cappedFirstPaint.get(name);
  /**
   * **مش مقطوعة ⇒ مفيش «باقي»** (٢٦ ديسمبر ٢٠٢٦): القايمة الصغيرة اللي اتحمّلت كاملة ما بيتبعتلهاش
   * حاجة بعد الرسم. قبل كده كانت بتترجع `true`، فالقراءة التانية بتحط القيمة القديمة فوق أي تعديل
   * حصل في الوقت ده — وده اللي ضيّع تعديل صامت في `offline-cache-speed`.
   */
  if (capped === undefined) return false;
  return qc.getQueryData([name]) === capped;
}

async function hydrateAtStart(db: IDBDatabase, prefix: string, qc: QueryClient): Promise<OfflineSnapshot | null> {
  const lazy = new Set<string>(LAZY_AT_START as readonly string[]);
  const wanted = (OFFLINE_KEYS as readonly string[]).filter((k) => !lazy.has(k) && !NOT_MIRRORED.includes(k));
  const loaded: OfflineSnapshot = {};
  let any = false;
  for (const name of wanted) {
    /**
     * **ما بنقراش قايمة الشاشة شايفاها** (٢٤ ديسمبر ٢٠٢٦، قياس التنقل): الحقن بيتنادى مع كل تنقلة
     * (`beforeLoad`)، فكان بيفك قايمة الـ١٠٨٣٧ فاتورة من IndexedDB من جديد كل مرة — ٧٢٣ مللي في
     * `onsuccess` + ٦٣٧ مللي GC في دوسة واحدة. القايمة اللي في الكاش مش محتاجة قراءة أصلاً.
     */
    if (qc.getQueryData([name]) !== undefined) continue;
    const tEntry = traceNow();
    const entry = await entryGet(db, prefix + name);
    if (!entry) continue;
    traceSince(`قراءة ${name}`, tEntry, `${Array.isArray(entry.data) ? (entry.data as unknown[]).length : 1} صف`);
    /**
     * **البداية الآمنة: قدر محدود لأول رسم** (٢٦ ديسمبر ٢٠٢٦، البرنامج واقف على «لسه بنجهّز الشاشة»).
     *
     * فكّ النسخة كلها (١٤+ ميجا JSON، آلاف الفواتير والسندات) على نفس الـthread قبل أول رسم كان
     * بيسدّ الشاشة. أول رسم بياخد **٥٠٠ فاتورة و٢٠٠ سند** — كفاية إن الرئيسية والقوايم تفتح —
     * والباقي بيتحمّل في الخلفية بعد الرسم. القايمة المقطوعة **بتتعلّم «لسه مش كاملة»** فما تعرضش
     * إجمالي ناقص كأنه صح.
     */
    const cap = FIRST_PAINT_ROWS[name];
    // **السطور بتتشال من نسخة الرام، مش من التخزين** (٢٨ ديسمبر ٢٠٢٦): `snap` اللي بيتحفظ في
    // `snapshotCache` بيحمل نفس السجلات اللي بتتحقن في الكاش — فلو شيلنا السطور من الكاش بس،
    // النسخة التانية بتفضل في الرام (القياس: ١٠٧٬٦١٥ كائن سطر بعد ما الـstrip اشتغل على الكاش).
    const withoutLines = stripListLines(name, entry.data);
    const src = withoutLines === entry.data ? entry : { ...entry, data: withoutLines };
    const truncated = cap !== undefined && Array.isArray(src.data) && (src.data as unknown[]).length > cap;
    const first = truncated ? { ...src, data: (src.data as unknown[]).slice(0, cap) } : src;
    any = true;
    loaded[name] = first;
    hydrateEntry(qc, name, first);
    if (truncated) {
      markNotLoaded(name);
      cappedFirstPaint.set(name, first.data as unknown[]);
    }
  }
  if (!any) return null;
  return loaded;
}

async function hydrateSnapshot(qc: QueryClient, userId: string): Promise<void> {
  const tDb = traceNow();
  const db = await openDb();
  traceSince("فتح التخزين", tDb, db ? "IndexedDB" : "localStorage");
  if (!db) {
    /**
     * **النسخة المفردة القديمة (localStorage): نفس سقف أول رسم** (٢٦ ديسمبر ٢٠٢٦). السقف مش
     * مربوط بمخزن معيّن — هو قاعدة «أول رسم ما يفكّش النسخة كلها». قبل كده كان المسار ده بيفك
     * كل حاجة، فالاختبار كان بيمسك إن السقف مش شغال عليه.
     */
    const snap = await read(userId);
    /**
     * **البنود والسندات ما بيتقراوش في البداية** (٢٦ ديسمبر ٢٠٢٦، قياس: الفتح ١٣ ثانية). المدخل ده
     * (`invoice_items`) **١٢.٨ ميجا** — أكبر حاجة في التخزين، والرئيسية مش محتاجاه. مسار IndexedDB
     * كان بيستثنيهم أصلًا (`LAZY_AT_START`)، ومسار النسخة المفردة كان بيفكّهم مع كل حاجة. القاعدة
     * بقت واحدة على المسارين: البداية ما تقرا بنود ولا سندات؛ اللي محتاجها بيطلبها.
     */
    const lazy = new Set<string>(LAZY_AT_START as readonly string[]);
    for (const [key, entry] of Object.entries(snap)) {
      if (!entry) continue;
      if (lazy.has(key)) continue;
      const cap = FIRST_PAINT_ROWS[key];
      const truncated = cap !== undefined && Array.isArray(entry.data) && (entry.data as unknown[]).length > cap;
      const first = truncated ? { ...entry, data: (entry.data as unknown[]).slice(0, cap) } : entry;
      hydrateEntry(qc, key, first);
      if (truncated) {
        markNotLoaded(key);
        cappedFirstPaint.set(key, first.data as unknown[]);
      }
    }
    if (typeof setTimeout === "function") {
      setTimeout(() => {
        void hydrateRestAfterPaint(qc, userId).catch(() => undefined);
      }, 0);
    }
    return;
  }
  const prefix = entryPrefix(userId);
  /**
   * **القوايم الثقيلة ما بتتحمّلش مع البداية** (٢٠ ديسمبر ٢٠٢٦، مينا: «في موبايلات مع المناديب أقل
   * من كده… عايزين نقلل ده خالص»).
   *
   * كان البداية بتقرا **كل** سجلات المستخدم (نسخة لكل فاتورة، نسخة لكل طرف، القوايم الكبيرة) وتحوّل
   * اللي فيها لكاش الاستعلامات: ٦٧ ألف سطر بنود و٣٣٠٠ سند و١٠٧٣٢ فاتورة في الذاكرة قبل أول شاشة.
   *
   * دلوقتي البداية بتحمّل بس اللي أول شاشة محتاجاه (الأطراف والإعدادات والأصناف والفواتير رؤوس).
   * البنود والسندات بيتقراوا **وقت الحاجة** من التخزين: أي شاشة تطلبهم بتقراهم من نسختهم المحفوظة،
   * ومش بيقعدوا في الذاكرة قبل كده.
   */
  const start = await hydrateAtStart(db, prefix, qc);
  if (!start) return;
  const snap = start;
  // والحقن في الكاش على دفعات: الشاشة بتاخد دورها بين كل دفعة والتانية، مش بعد كل سجل.
  const names = Object.keys(snap);
  const CHUNK = 40;
  for (let i = 0; i < names.length; i += CHUNK) {
    for (const name of names.slice(i, i + CHUNK)) {
      const entry = snap[name];
      if (entry) hydrateEntry(qc, name, entry);
    }
    if (i + CHUNK < names.length) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
    }
  }
  /**
   * **عدّاد السطور في الرام** (٢٨ ديسمبر ٢٠٢٦، طلب الوالد: «من غير عدّاد مش هقبل»).
   *
   * بيطبع كام سطر فاتورة اتحمّل جوّه مستندات القايمة بعد الشيل — المفروض **صفر**. والميرور
   * (`invoice_items`) بيتحمّل لوحده للقوايم والحسابات. الرقمين مع بعض هو اللي بيقول إن الشيل اشتغل
   * فعلًا، بدل ما نفترضه زي ما حصل في خمس كوميتات.
   */
  try {
    if (openTraceEnabled()) {
      const rows = Array.isArray(snap["invoices"]?.data) ? (snap["invoices"].data as Array<Record<string, unknown>>) : [];
      let linesInDocs = 0;
      let docsWithLines = 0;
      for (const row of rows) {
        const lines = row?.["invoice_items"];
        if (Array.isArray(lines) && lines.length) {
          docsWithLines += 1;
          linesInDocs += lines.length;
        }
      }
      const mirror = snap["invoice_items"]?.data;
      traceOpen(
        "سطور-الرام",
        `${linesInDocs} سطر جوه ${docsWithLines} مستند · ميرور ${Array.isArray(mirror) ? (mirror as unknown[]).length : "مش محمّل"} · ${rows.length} صف`,
      );
    }
  } catch (e) {
    console.warn("[lines-in-ram] trace failed", e);
  }
  snapshotCache = { uid: userId, marker: await storageMarker(userId), snap };
}

/**
 * Takes a deleted invoice out of the saved copy of the lists (and drops its own saved copy), so a
 * restart does not bring it back from the device while the full history is still downloading.
 */
/**
 * **بيفضّي نسخة الجهاز اللي في الذاكرة** (٢٠ ديسمبر ٢٠٢٦). النسخة دي بتتحوّل لكائنات JS كاملة عشان
 * الشاشات تقرا منها بسرعة، وبعد ما التنزيل يخلص بتبقى نسخة تانية من نفس البيانات في الذاكرة.
 * اللي في التخزين ما بيتلمسش: أي قراءة بعد كده بترجع تقرا منه.
 */
export function releaseSnapshotCache(): void {
  snapshotCache = null;
}

/** للقياس: حجم نسخة الجهاز اللي في الذاكرة (عدد المفاتيح). */
export function snapshotCacheKeys(): number {
  return snapshotCache ? Object.keys(snapshotCache.snap).length : 0;
}

export async function forgetInvoiceInMirror(userId: string, invoiceId: string): Promise<void> {
  if (!userId) return;
  const snap = await currentSnapshot(userId);
  /**
   * **`invoices_full` كانت مش في القايمة** (٢٨ ديسمبر ٢٠٢٦): الفاتورة المحذوفة كانت بتفضل في
   * `invoices_full`، و`readAll("invoices")` بيقراه **قبل** `invoices` — يعني الفاتورة ترجع تظهر
   * بعد الحذف على أي شاشة بتقرا منه.
   */
  const invoiceLists = ["invoices", "invoices_recent", "invoices_page", "invoices_full"];
  const touched: string[] = [];
  for (const key of Object.keys(snap)) {
    if (!invoiceLists.includes(key.split(":")[0] ?? "")) continue;
    const entry = snap[key];
    if (entry && Array.isArray(entry.data)) {
      snap[key] = { ...entry, data: (entry.data as Invoice[]).filter((r) => r.id !== invoiceId) };
      touched.push(key);
    }
  }
  /**
   * **بنود الفاتورة المحذوفة كانت بتفضل** (٢٨ ديسمبر ٢٠٢٦، مراجعة مستقلة: ١٠٧ سطر يتيم في ١٨
   * فاتورة محذوفة، بـ٤٧٬٦٥٥٫٢٧ في تقارير البنود). الحذف كان بيشيل الفاتورة من القوايم وصفّها
   * (`invoice:<id>`) وما بيلمسش `invoice_items` — فالسطور تفضل بلا فاتورة وتتحسب في الأكثر مبيعًا
   * والتكلفة والربح. دلوقتي بنودها بتتشال في نفس العملية.
   */
  const itemsEntry = snap["invoice_items"];
  if (itemsEntry && Array.isArray(itemsEntry.data)) {
    const before = itemsEntry.data as Array<{ invoice_id?: string | null }>;
    const kept = before.filter((row) => String(row?.invoice_id ?? "") !== invoiceId);
    if (kept.length !== before.length) {
      snap["invoice_items"] = { ...itemsEntry, data: kept };
      touched.push("invoice_items");
    }
  }
  delete (snap as Record<string, unknown>)[`invoice:${invoiceId}`];
  // حذف صف صريح: المسار الوحيد اللي مسموح له يقلّل قايمة فواتير.
  await writeEntries(userId, snap, touched, [`invoice:${invoiceId}`], { allowShrink: true });
}

/**
 * Says these saved lists were written before a change the user just made, so the next read asks the
 * server for them instead of trusting the copy.
 *
 * The rows are kept: a phone with no link still opens the list, on the last number it had. What
 * changes is that the copy no longer counts as current - the customers list kept showing the
 * balance from before a receipt because the copy was written a moment earlier and looked fresh.
 */
export async function markOfflineStale(names: string[], userId: string | null = null): Promise<void> {
  if (names.length === 0) return;
  const uid = userId ?? storedUserId() ?? (await lastUser());
  if (!uid) return;
  /**
   * **الوسم بيتكتب على الأسماء المطلوبة بس** (٢٤ ديسمبر ٢٠٢٦، قياس التهنيج).
   *
   * الدالة كانت بتقرا **النسخة كلها** (`currentSnapshot` → كل صف في المخزن: قايمة لكل شاشة،
   * وصف لكل فاتورة اتفتحت، وصف لكل طرف) عشان تحط `staleAt` على صف أو اتنين. على جهاز مينا ده
   * آلاف الصفوف وميجابايتات، وبيحصل **عند كل تنقلة بين الشاشات** لأن الكويري بيفشل (مفيش نت)
   * فبينادى الوسم. القياس بـ٤× throttling: التنقلة ١٠٩–٥٢٢ مللي، وأغلبها في `onsuccess` بتاع
   * IndexedDB و`garbage collector` — نسخ الصفوف كلها وإعادة كتابتها.
   *
   * القراءة بقت على الأسماء المطلوبة بس، والكتابة على نفس الأسماء. نفس النتيجة بالحرف، من غير
   * ما الصفوف التانية تتحرك.
   */
  const db = await openDb();
  const at = Date.now();
  if (!db) {
    const snap = await read(uid);
    const touched = names.filter((n) => snap[n]);
    if (touched.length === 0) return;
    for (const name of touched) snap[name] = { ...snap[name]!, staleAt: at };
    await writeEntries(uid, snap, touched);
    return;
  }
  const prefix = entryPrefix(uid);
  const touched: Record<string, OfflineEntry> = {};
  for (const name of names) {
    const entry = await entryGet(db, prefix + name);
    if (entry) touched[name] = { ...entry, staleAt: at };
  }
  const putNames = Object.keys(touched);
  if (putNames.length === 0) return;
  const ok = await entriesPut(db, prefix, touched as OfflineSnapshot, putNames);
  if (!ok) return;
  if (snapshotCache && snapshotCache.uid === uid) {
    for (const name of putNames) {
      const row = touched[name];
      if (row && snapshotCache.snap[name]) snapshotCache.snap[name] = row;
    }
    snapshotCache = { ...snapshotCache, marker: await storageMarker(uid) };
  }
}

/**
 * كل نسخة الجهاز بقت قديمة من غير ما تتمسح: الصفوف تفضل (الشاشة تفتح أوفلاين)، والكويري بيسأل
 * السيرفر من أول لحظة، والعلامات القديمة ما بتمنحش ثقة لأنها مربوطة بنسخة بيانات تانية.
 */
export async function markAllOfflineStale(userId: string): Promise<void> {
  try {
    const snap = await currentSnapshot(userId);
    const keys = Object.keys(snap);
    if (keys.length === 0) return;
    const at = Date.now();
    for (const key of keys) snap[key] = { ...snap[key]!, staleAt: at };
    await writeEntries(userId, snap, keys);
  } catch {
    /* الفشل هنا ما يمنعش التشغيل: النسخة تفضل زي ما هي والكويري بيسأل السيرفر برضه */
  }
}

/**
 * القايمة كاملة زي ما التطبيق بيقراها في كل مكان (نفس قارئ التخزين، مش تنسيق تاني): بس النسخة
 * المحفوظة تحت اسم القايمة نفسه. نسخة «invoices_page» نافذة ناقصة، فما ينفعش تتحسب قايمة كاملة.
 */
/**
 * النسخة المحفوظة لأي اسم تحت المفتاح ده.
 *
 * القايمة المحفوظة بتتسمى `invoices:<scope>` (المفتاح كامل)، فقراءة `invoices` بالاسم المجرد
 * بترجع فاضي — واللي بيقراها كان بيحسب إن الجهاز ما عليهوش نسخة ويرجع لتنزيل التاريخ كله.
 */
export async function readSavedListLoose<T>(key: OfflineKey): Promise<T[] | undefined> {
  try {
    const userId = storedUserId() ?? (await lastUser());
    if (!userId) return undefined;
    const db = await openDb();
    if (!db) {
      const snap = await read(userId);
      let loose: T[] | undefined;
      for (const [name, entry] of Object.entries(snap)) {
        if (name !== key && !name.startsWith(`${key}:`)) continue;
        if (Array.isArray(entry?.data) && (!loose || (entry.data as unknown[]).length > loose.length)) {
          loose = entry.data as T[];
        }
      }
      return loose;
    }
    /**
     * **قراءة قايمة واحدة مش النسخة كلها** (٢٤ ديسمبر ٢٠٢٦، قياس التنقل).
     *
     * الدالة كانت بتقرا **النسخة كلها** (`read` → كل صف في المخزن) عشان تلاقي قايمة واحدة — وده
     * على جهاز مينا آلاف الصفوف وميجابايتات، في كل شاشة تطلب قايمة محفوظة. القياس على vc253:
     * `onsuccess` بتاع offline-cache ٦٨٨ مللي + GC ٣٩٩ في تنقلة واحدة، والتنقل فضل ٣١٣–٤٥٨.
     *
     * دلوقتي: الصف بالاسم الأول (`entryGet`)، وبعدها اللي تحت البادئة بس (`entriesRead(prefix)`).
     */
    const prefix = entryPrefix(userId);
    const exact = await entryGet(db, prefix + key);
    let best = Array.isArray(exact?.data) ? (exact.data as T[]) : undefined;
    const named = await entriesRead(db, `${prefix}${key}:`);
    for (const entry of Object.values(named ?? {})) {
      if (Array.isArray(entry?.data) && (!best || (entry.data as unknown[]).length > best.length)) {
        best = entry.data as T[];
      }
    }
    return best;
  } catch {
    return undefined;
  }
}

export async function readSavedList<T>(key: OfflineKey): Promise<T[] | undefined> {
  /**
   * **مين بيقرا القايمة دي وكام صف** (٢٨ ديسمبر ٢٠٢٦، سؤال الذاكرة): البوابة شافت ٥٤٬٢٨٧ صف
   * `invoice_items` في الرام، والهيدريشن ما بيقراش `invoice_items` أصلاً (`LAZY_AT_START`). يعني
   * فيه قارئ تاني بيسحب الميرور كله. السطر ده بيقول اسم القايمة وعدد صفوفها ومين نادى — من غير
   * `?trace=open` مفيش أي شغل (traceNow بترجع ٠ وtraceSince بتخرج فورًا).
   */
  const tRead = traceNow();
  try {
    const entry = await readEntryNamed<T>(key);
    if (!entry || !Array.isArray(entry.data)) return undefined;
    if (tRead) {
      const frame = (new Error().stack ?? "").split("\n").slice(2, 4).join(" ← ").replace(/https?:\/\/[^ )]+\//g, "");
      traceSince(`read:list:${key}`, tRead, `${(entry.data as unknown[]).length} صف · ${frame}`);
    }
    return entry.data as T[];
  } catch {
    return undefined;
  }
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

/**
 * **الاسم بيتقرا من أي سكوب مسجّل على الجهاز** (٢٥ ديسمبر ٢٠٢٦، بيانات الجهاز: فاتورة مسترجعة
 * مكتوبة تحت `...:u:<user>:local-company-…|invoice:<id>` والقراءة بتدوّر في سكوب تاني فترجع فاضية —
 * «الفاتورة مش موجودة على الجهاز» وهي مكتوبة بالكامل).
 *
 * مفتاح الصف = `${userKey}|${name}`، و`userKey` جواه **الشركة** (`cacheScope`). الشركة بتتغيّر بين
 * الكتابة والقراءة (استرجاع بيحددها، وفتح جديد لسه ما حددهاش) — فالاسم نفسه بيتلاقى في سكوب تاني.
 * القراءة بتجرّب: سكوب الشركة الحالي، و«none»، وكل شركة مسجّلة للمستخدم ده. **اسم واحد، أي سكوب.**
 */
async function readEntryAcrossScopes<T>(name: string, userId: string): Promise<T | undefined> {
  const scopes = new Set<string>(["none"]);
  try {
    const stored = localStorage.getItem(`scope-branches-v1:${userId}`);
    if (stored) for (const cid of Object.keys(JSON.parse(stored) as Record<string, unknown>)) scopes.add(cid);
  } catch {
    /* مفيش سكوبات مسجّلة */
  }
  const db = await openDb();
  // **وكل سكوب اتكتب فيه للمستخدم ده فعلًا** — من مفاتيح التخزين نفسها، مش من سجل منفصل ممكن يكون
  // ناقص. في المتصفح الصفوف في IndexedDB (مفيش مفاتيح localStorage)، فالقراءة من فهرس الـIndexedDB
  // كمان: أي مفتاح شكله `<prefix><scope>|<name>` بيدّي سكوب.
  const userPrefix = `${VERSION}:u:${userId}:`;
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith(userPrefix) && !k.includes("|")) scopes.add(k.slice(userPrefix.length));
    }
  } catch {
    /* التخزين مش متاح */
  }
  /**
   * **مفيش مسح لكل مفاتيح المستخدم** (٢٥ ديسمبر ٢٠٢٦): المسح كان بيكلّف أكتر من سقف الثانية اللي
   * شاشة الفاتورة بتستناه، فالقراءة كانت بترجع فاضي قبل ما توصل. السكوبات المعروفة كفاية:
   * الحالي، و`none`، واللي في `scope-branches-v1`، واللي في مفاتيح التخزين.
   */
  /**
   * **القايمة الفاضية مش بتكسب على قايمة فيها صفوف** (٢٥ ديسمبر ٢٠٢٦، قرار المراجع): الصف اللي
   * اتلقى `[]` كان بيوقف السلسلة، فمعرّف محلي عنده صف فاضي كان بيحجب ٣٠ فاتورة تحت معرّف تاني.
   * الفاضي بيتسجّل كاحتياطي وبنكمّل؛ ولو مفيش صف فيه صفوف في أي مكان، الفاضي هو الإجابة.
   */
  let firstEmpty: unknown;
  const isEmpty = (v: unknown) => Array.isArray(v) && v.length === 0;
  for (const scope of scopes) {
    const prefix = `${VERSION}:u:${userId}:${scope}|`;
    if (prefix === entryPrefix(userId)) continue;
    if (db) {
      const entry = await entryGet(db, prefix + name);
      const data = entry && "data" in entry ? entry.data : undefined;
      if (isEmpty(data)) {
        if (firstEmpty === undefined) firstEmpty = data;
        continue;
      }
      if (data !== undefined) {
        /**
         * **الصف بيتنقل لسكوب الشركة أول ما يتلاقى** (٢٥ ديسمبر ٢٠٢٦): الاسترجاع بيكتب تحت `none`
         * (الشركة لسه ما اتحددتش)، والشاشة بتقرا بسكوب الشركة. بدل ما كل قراءة تدوّر في السكوبات،
         * أول قراءة ناجحة بتنسخ الصف للسكوب الحالي — الهجرة بتحصل مرة واحدة، من غير مسح ولا إعادة
         * كتابة للتاريخ كله.
         */
        void writeOfflineEntryOnly(userId, name, { data, savedAt: Date.now() }).catch(() => undefined);
        return data as T;
      }
      continue;
    }
    // من غير IndexedDB: النسخة محفوظة كنص لكل سكوب، فبيتقرا سكوب سكوب (مش `read(userId)` اللي بيقرا
    // السكوب الحالي بس).
    const raw = localStorage.getItem(`${VERSION}:u:${userId}:${scope}`);
    if (!raw) continue;
    const snap = JSON.parse(raw) as Record<string, { data?: unknown } | undefined>;
    const data = snap?.[name]?.data;
    if (isEmpty(data)) {
      if (firstEmpty === undefined) firstEmpty = data;
      continue;
    }
    if (data !== undefined) return data as T;
  }
  /**
   * **المعرّف المحلي بيتغيّر، والبيانات بتفضل عليه** (٢٥ ديسمبر ٢٠٢٦، P0 من المراجعة: بعد الريلود
   * كل الشاشات صفر و`doc_counts` صفر، والمخزن فيه ٣٠ فاتورة).
   *
   * المعرّف المحلي (`local-<وقت>-<عشوائي>`) بيتولّد من جديد لما الجلسة المحفوظة ما تتقريش، والصفوف
   * بتفضل مكتوبة تحت المعرّف القديم. و`readAll` و`invoicesQuery` بينادوا معرّفين مختلفين (`lastUser`
   * و`storedUserId`)، فالصفوف تحت معرّف تالت ما بتتقراش من أي مسار.
   *
   * المعرّفات `local-*` مش حسابات: كلها ملفات على **نفس الجهاز** لنفس اللي شغّال عليه. فآخر محاولة
   * قراءة هي نفس الاسم تحت أي معرّف محلي تاني — والصف بيتنسخ للمعرّف الحالي أول ما يتلاقى.
   * الشرط: المعرّف الحالي نفسه محلي. حساب سيرفر ما بيقراش ملف محلي.
   */
  /**
   * **آخر محاولة: نفس الاسم تحت أي سكوب لنفس المستخدم، وأي معرّف محلي على الجهاز** (٢٥ ديسمبر
   * ٢٠٢٦، قياس المراجع: عدد مفاتيح `…|invoice:<id>` للشركة الحالية **صفر**، وشركة تانية على نفس
   * الجهاز عندها عشرات ⇒ صفحة الفاتورة تقول «مش موجودة على الجهاز»).
   *
   * السكوبات المعروفة (`none` + `scope-branches-v1` + مفاتيح localStorage) مش كلها: الشركة اللي
   * اتكتبت فيها الفاتورة ممكن تكون اتشالت من السجل. المفتاح نفسه هو الدليل، فبندوّر في مفاتيح
   * المستخدم كلها. المعرّفات `local-*` التانية برضه مقبولة: كلها ملفات على نفس الجهاز.
   */
  const otherLocal = (owner: string) => owner.startsWith("local-") && owner !== userId;
  const sameUser = (owner: string) => owner === userId;
  const suffix = `|${name}`;
  if (db) {
    const all = await entryKeys(db, `${VERSION}:u:`);
    for (const k of all) {
      if (!k.endsWith(suffix)) continue;
      const rest = k.slice(`${VERSION}:u:`.length);
      const owner = rest.slice(0, rest.indexOf(":"));
      if (!sameUser(owner) && !(userId.startsWith("local-") && otherLocal(owner))) continue;
      const entry = await entryGet(db, k);
      const data = entry && "data" in entry ? entry.data : undefined;
      if (isEmpty(data)) {
        if (firstEmpty === undefined) firstEmpty = data;
        continue;
      }
      if (data !== undefined) {
        void writeOfflineEntryOnly(userId, name, { data, savedAt: Date.now() }).catch(() => undefined);
        return data as T;
      }
    }
    return firstEmpty as T | undefined;
  }
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(`${VERSION}:u:`) || k.includes("|")) continue;
      const rest = k.slice(`${VERSION}:u:`.length);
      /**
       * **حساب سيرفر ما بيقراش ملف محلي** (٣١ ديسمبر ٢٠٢٦): فرع IndexedDB كان بيحرس الشرط ده
       * (`userId.startsWith("local-")`)، وفرع localStorage كان بيقبل أي معرّف `local-*` من غير
       * الحارس — فحساب سيرفر على نفس الجهاز كان بيقرا فواتير/سندات ملف محلي تاني ويسيبها في
       * الكاش بتاعه. الحارس بقى واحد في الفرعين.
       */
      if (!(userId.startsWith("local-") && otherLocal(rest.slice(0, rest.indexOf(":"))))) continue;
      const snap = JSON.parse(localStorage.getItem(k) ?? "{}") as Record<string, { data?: unknown } | undefined>;
      const data = snap?.[name]?.data;
      if (isEmpty(data)) {
        if (firstEmpty === undefined) firstEmpty = data;
        continue;
      }
      if (data !== undefined) return data as T;
    }
  } catch {
    /* التخزين مش متاح */
  }
  return firstEmpty as T | undefined;
}

/**
 * **الصف بيتلاقى بالمعرّف مهما كان السكوب** (٢٥ ديسمبر ٢٠٢٦، P0 من المراجع: تعديل أي فاتورة محفوظة
 * «الفاتورة مش موجودة على الجهاز»، والفاتورة نفسها مش داخلة في كشف الحساب ولا مبيعات اليوم).
 *
 * المفتاح جواه السكوب (`ocache-v2:u:<user>:<scope>|<name>`)، والسكوب بيتغيّر بين الكتابة والقراءة
 * (استرجاع بيكتب و`activeCompanyId()` لسه فاضي = `none`، وبعدين الشاشة بتقرا بسكوب الشركة). المعرّف
 * نفسه فريد، فمش محتاج سكوب يحدده: **بنطابق آخر جزء من المفتاح (`|invoice:<id>`) في كل مفاتيح
 * المستخدم**، ونرجّع أول صف فيه بيانات.
 */
async function readEntryByIdAnyScope<T>(name: string, userId: string): Promise<T | undefined> {
  const suffix = `|${name}`;
  const db = await openDb();
  if (db) {
    const keys = await entryKeys(db, `${VERSION}:u:${userId}:`);
    /**
     * **الأحدث يكسب** (٢٧ ديسمبر ٢٠٢٦): نفس المستند ممكن يكون مكتوب تحت أكتر من سكوب (شركة/فرع
     * قديم وجديد). اختيار أول مفتاح كان ممكن يرجّع نسخة أقدم — فبنقرا كل المطابقات وناخد الأحدث
     * `savedAt`. العدد صغير (نسخة أو اتنين للفاتورة نفسها).
     */
    const hits = keys.filter((k) => k.endsWith(suffix));
    let best: { data: T; savedAt: number } | undefined;
    for (const hit of hits) {
      const entry = await entryGet(db, hit);
      const data = entry && "data" in entry ? entry.data : undefined;
      if (data === undefined) continue;
      const savedAt = entry && "savedAt" in entry ? Number(entry.savedAt) || 0 : 0;
      if (!best || savedAt > best.savedAt) best = { data: data as T, savedAt };
    }
    if (best) {
      void writeOfflineEntryOnly(userId, name, { data: best.data, savedAt: Date.now() }).catch(() => undefined);
      return best.data;
    }
    return undefined;
  }
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || !k.startsWith(`${VERSION}:u:${userId}:`) || !k.endsWith(suffix)) continue;
      const snap = JSON.parse(localStorage.getItem(k) ?? "{}") as Record<string, { data?: unknown } | undefined>;
      const data = snap?.[name]?.data;
      if (data !== undefined) {
        void writeOfflineEntryOnly(userId, name, { data, savedAt: Date.now() }).catch(() => undefined);
        return data as T;
      }
    }
  } catch {
    /* التخزين مش متاح */
  }
  return undefined;
}

export async function readOfflineEntry<T = unknown>(
  key: string,
  userId: string | null = null,
): Promise<T | undefined> {
  // The signed-in user first: «last user» is whoever used the phone before, and a second user on the
  // same phone must not read the first one's saved lists.
  // سجل واحد بالاسم، من غير ما تتقرا النسخة كلها عشان قايمة واحدة.
  /**
   * **الصف الفاضي ما بيوقفش السلسلة** (٢٥ ديسمبر ٢٠٢٦، قرار المراجع): كان `if (entry) return
   * entry.data` بيرجّع `[]` فورًا، فصف فاضي تحت المعرّف الحالي بيحجب ٣٠ فاتورة تحت معرّف محلي تاني.
   * الفاضي بيبقى احتياطي: بنكمّل، ولو مفيش أي صف فيه صفوف في أي مكان، بنرجّعه هو.
   */
  const emptyList = (v: unknown) => Array.isArray(v) && v.length === 0;
  const entry = await readEntryNamed<T>(key).catch(() => undefined);
  if (entry && !emptyList(entry.data)) return entry.data;
  const uid = userId ?? storedUserId() ?? (await lastUser());
  /**
   * **المستند بمعرّفه: قراءة المفتاح الصح من أول مرة** (٢٧ ديسمبر ٢٠٢٦، شكوى مينا الحية).
   *
   * `invoice:<id>` بيتكتب بمفتاح فيه السكوب (`…:u:<user>:<scope>|invoice:<id>`)، والقراءة بتيجي
   * بالاسم المجرّد. الترتيب القديم كان: الاسم → **قراءة النسخة كلها** (`read(uid)`) → لفّ على
   * السكوبات. على جهاز فيه ١٠٨٠٥ فاتورة ده معناه قراءة كل المستندات عشان فاتورة واحدة، و`invoiceQuery`
   * ليها سقف ثانية واحدة (`data.ts:3367`) — لو عدّاه بترجع صف القايمة **بلا بنود**، والشاشة تقول
   * «محتاجة نت» وهو متصل.
   *
   * دلوقتي المطابقة بآخر جزء من المفتاح بتيجي قبل قراءة النسخة، والصف بيتكتب بالاسم المجرّد بعدها
   * (القراءة اللي بعدها تبقى مباشرة). القراءة بتختار **الأحدث `savedAt`** لو فيه أكتر من نسخة.
   */
  if (key.startsWith("invoice:") && uid) {
    const byId = await readEntryByIdAnyScope<T>(key, uid).catch(() => undefined);
    if (byId !== undefined) return byId;
  }
  const direct = (await read(uid))[key]?.data as T | undefined;
  if (direct !== undefined && !emptyList(direct)) return direct;
  const viaScope = await readEntryAcrossScopes<T>(key, uid).catch(() => undefined);
  if (viaScope !== undefined) return viaScope;
  if (entry) return entry.data;
  if (direct !== undefined) return direct;
  /**
   * **المستندات بالمعرّف: مطابقة آخر المفتاح** — الفاتورة والسند بيتكتبوا بمفتاح فيهم السكوب،
   * والقراءة بتيجي بسكوب تاني. المعرّف فريد، فمطابقة الجزء الأخير بتحل الحالة مهما كان السكوب.
   */
  if (key.startsWith("invoice:")) return readEntryByIdAnyScope<T>(key, uid).catch(() => undefined);
  return undefined;
}

/**
 * قراءة الصف بالاسم الكامل وبعده الاسم القديم (ترحيل للخلف).
 *
 * `readOfflineEntry("settings")` ما بتلاقيش الصف اللي متخزّن باسم `settings:none` — الاسم جزء من
 * المفتاح، مش سكوب. القياس الحيّ على vc385: إعدادات محفوظة على الجهاز والنسخة تقول «ناقصة».
 */
export async function readOfflineEntryAnyName<T = unknown>(
  name: string,
  userId: string | null = null,
): Promise<T | undefined> {
  for (const alias of offlineEntryAliases(name)) {
    const row = await readOfflineEntry<T>(alias, userId).catch(() => undefined);
    if (row !== undefined) return row;
  }
  return undefined;
}

/**
 * كتابة الصف تحت الاسم الكامل **والقديم** مع بعض: الشاشات القديمة والنسخة والاسترجاع كلهم يلاقوه،
 * والترحيل بيحصل من غير ما حد يمسك ملف مخزّن بإيده.
 */
export async function writeOfflineEntryAnyName(
  userId: string,
  name: string,
  entry: OfflineEntry,
): Promise<void> {
  for (const alias of offlineEntryAliases(name)) {
    await writeOfflineEntry(userId, alias, entry).catch(() => undefined);
  }
}

/* ---- invoice lines kept for the reports and profits screens ---- */

const LINES_KEY = (userId: string) => `${VERSION}:lines:${userId}`;
/**
 * البطاقة الصغيرة اللي جنب الميرور: `savedAt` و`scope` و`fromIso` وعدد الصفوف بس (٢٠ ديسمبر ٢٠٢٦).
 *
 * الميرور على بيانات مينا ~٤١ ميجا على ٣٨ ألف فاتورة، وقراءته بتقرا النص كله من التخزين وتجمّعه
 * وتمرّ عليه بـregex عشان تعرف `savedAt` — حتى لو الشاشة عايزة سطر واحد منه. القياس على نفس
 * الحجم: **٧٧ مللي في كل نداء** والقراءة الساخنة (الـparse متخزّن) بتبان زي الباردة تقريبًا،
 * لأن اللي بيتدفع هو قراءة النص مش الـparse.
 *
 * البطاقة بتتقرا في مللي ثانية، ولو `savedAt` و`scope` زي اللي في الكاش، النداء بيرجّع الكاش
 * من غير ما يلمس النص الكبير. بتتكتب **بعد** الأجزاء (آخر حاجة)، فبطاقة بلا أجزاء ما بتحصلش.
 */
const LINES_META_KEY = (userId: string) => `${VERSION}:lines-meta:${userId}`;

/**
 * **بصمة أعمدة ميرور البنود** (٢٢ ديسمبر ٢٠٢٦). الميرور المحفوظ على جهاز نزل قبل ما `promo_kind` و
 * `promo_name` يتضافوا، فأرقام العروض والبونص بتفضل صفر عنده حتى بعد إصلاح الأعمدة — لازم تنزيل جديد.
 * رفع الرقم ده بيخلّي الميرور القديم **ما يتخدمش**، والتنزيل يعيد بناءه بالأعمدة الجديدة.
 */
export const LINES_SCHEMA = "lines-v2-promo";

/** كم مرة اتقرا نص الميرور كله — للتستات بس. */
let linesFullReads = 0;
export function linesFullReadsForTests(): number {
  return linesFullReads;
}
/**
 * نسخة البنود بتتكتب على أجزاء.
 *
 * سنة من البنود ~٢٠ ميجا نص واحد: IndexedDB بيرفض السجل الكبير أحيانًا (quota/معاملة اتقتلت) والمرآة
 * بتفضل زي ما هي في صمت. الأجزاء ٤ ميجا، والعدّاد بيتكتب **آخر** حاجة، فنسخة نصها مكتوب ما بتبانش
 * كاملة (١٨ ديسمبر ٢٠٢٦).
 */
const LINES_CHUNK_CHARS = 4_000_000;

async function writeLinesText(key: string, text: string): Promise<void> {
  // نسخة عادية (أقل من ٤ ميجا): سجل واحد زي ما كان — التقسيم للنسخ الكبيرة بس.
  if (text.length <= LINES_CHUNK_CHARS) {
    await writeRawKey(key, text);
    return;
  }
  const count = Math.max(1, Math.ceil(text.length / LINES_CHUNK_CHARS));
  for (let i = 0; i < count; i++) {
    await writeRawKey(`${key}#${i}`, text.slice(i * LINES_CHUNK_CHARS, (i + 1) * LINES_CHUNK_CHARS));
  }
  await writeRawKey(`${key}#count`, String(count));
}

async function readLinesText(key: string): Promise<string | null> {
  linesFullReads++;
  const count = Number(await readRawKey(`${key}#count`));
  if (!Number.isFinite(count) || count <= 0) return readRawKey(key); // نسخة قديمة بسجل واحد
  let out = "";
  for (let i = 0; i < count; i++) {
    const part = await readRawKey(`${key}#${i}`);
    if (part === null) return null; // جزء ناقص = مفيش نسخة، مش نسخة مقصوصة
    out += part;
  }
  return out;
}

/**
 * The lines of the last N days, so the reports, the profits and the uncosted-items screens open
 * with no connection instead of waiting on a request that cannot finish. Kept apart from the list
 * snapshot: it is big and only changes when it is refreshed, while the snapshot is rewritten on
 * every change to any list.
 */
export interface LinesMirror {
  /**
   * Where the copy was written: user, company and data epoch. A record without it (written by an
   * older version) or with a different one is never served, even when it could not be deleted.
   */
  scope?: string;
  /** بصمة الأعمدة اللي الميرور اتنزل بيها (`LINES_SCHEMA`). */
  schema?: string;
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

/**
 * The scope a lines copy belongs to: user, company on screen and the data epoch this device is on.
 * Read at the moment of use, so a company switch or an epoch change makes every older copy
 * unreadable at once, without waiting for the deletion to finish.
 */
export function linesScopeKey(userId: string): string | null {
  const company = cacheScope(userId);
  // The company is not resolved yet: a copy cannot be placed, so nothing is read or written.
  if (company === "none") return null;
  /**
   * **جهاز بلا إيبوك ما يقراش وما يكتبش** (٢٨ ديسمبر ٢٠٢٦ — تراجع عن تعديل `e0`).
   *
   * الفرضية اللي بنى عليها `e0` كانت غلط: `linesScopeKey` بتحكم **مرآة البنود بس**، ومفتاح المستند
   * (`invoice:<id>`) بيتكوّن من `userKey` + `cacheScope` ومش بيقرا الإيبوك ولا الفرع ولا الدور. فحلّ
   * مشكلة «مستند مش بيتكتب» من هنا كان بيخلط نطاقين، والاختبار `lines-mirror-scope` بيحمي القاعدة
   * المقصودة. رجعنا للأصل: بلا إيبوك ⇒ `null`.
   */
  const epoch = storedDataEpoch(userId);
  if (!epoch) return null;
  return `${userId}|${company}|${epoch}|${linesNonce(userId)}`;
}

const NONCE_KEY = (userId: string) => `${VERSION}:lines-nonce:${userId}`;

/**
 * Changes every time the copy is invalidated and is part of the scope, so a copy that could not be
 * deleted (storage refused, app killed mid-delete) is still unreadable, and coming back to the same
 * company and epoch later does not bring it back.
 */
function linesNonce(userId: string): string {
  try {
    return localStorage.getItem(NONCE_KEY(userId)) ?? "0";
  } catch {
    return "0";
  }
}

function bumpLinesNonce(userId: string): void {
  try {
    localStorage.setItem(NONCE_KEY(userId), `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`);
  } catch {
    /* storage disabled: nothing was saved there either */
  }
}

/** Bumped each time the copy is invalidated, so work that started before it cannot write after it. */
let linesGeneration = 0;

export interface LinesToken {
  scope: string | null;
  gen: number;
}

/** Taken BEFORE a fetch starts and handed to the save: a fetch from a previous scope is dropped. */
export function linesToken(userId: string): LinesToken {
  return { scope: linesScopeKey(userId), gen: linesGeneration };
}

/**
 * **النسخة المقروءة من البنود بتتشال من الرام** (٢٢ ديسمبر ٢٠٢٦).
 *
 * `parsedLines` بيفضل ماسك **كل** البنود (٦٧ ألف سطر ≈ ٢٤ ميجا) بعد ما الشاشة اللي طلبتها تقفل —
 * نسخة تانية جنب كاش الاستعلامات. اللي في التخزين ما بيتلمسش: أي قراءة بعد كده بترجع تقرا من
 * التخزين تاني (١١٦ مللي).
 */
export function releaseLinesMirror(): void {
  parsedLines = null;
}

export async function readLinesMirror(userId?: string | null): Promise<LinesMirror | undefined> {
  const uid = userId ?? (await lastUser());
  if (!uid) return undefined;
  // A read that starts while an invalidation is running waits for it.
  if (wiping) await wiping;
  const scopeNow = linesScopeKey(uid);
  if (scopeNow === null) return undefined;
  const genAtStart = linesGeneration;
  // البطاقة الصغيرة الأول: لو الكاش طابقها، النداء خلص من غير ما يقرا نص الميرور.
  const meta = readLinesMeta(await readRawKey(LINES_META_KEY(uid)));
  if (genAtStart !== linesGeneration || scopeNow !== linesScopeKey(uid)) return undefined;
  if (meta) {
    // نفس حكم النص: نسخة شركة تانية أو فترة تانية مش بتتخدم.
    if (meta.scope !== scopeNow) return undefined;
    if (
      parsedLines &&
      parsedLines.uid === uid &&
      parsedLines.savedAt === meta.savedAt &&
      parsedLines.mirror.scope === scopeNow
    ) {
      return parsedLines.mirror;
    }
  }
  const text = await readLinesText(LINES_KEY(uid));
  // The read is asynchronous: the scope or the copy may have been invalidated while it ran.
  if (genAtStart !== linesGeneration || scopeNow !== linesScopeKey(uid)) return undefined;
  if (!text) {
    parsedLines = null;
    return undefined;
  }
  const stamp = Number(/"savedAt":(\d+)/.exec(text)?.[1] ?? NaN);
  if (
    parsedLines &&
    parsedLines.uid === uid &&
    Number.isFinite(stamp) &&
    parsedLines.savedAt === stamp &&
    parsedLines.mirror.scope === scopeNow
  ) {
    return parsedLines.mirror;
  }
  try {
    const v = JSON.parse(text) as LinesMirror;
    if (!Array.isArray(v?.rows)) return undefined;
    // Unscoped (older version) or from another company / epoch: not served. The next fetch rebuilds it.
    if (v.scope !== scopeNow) return undefined;
    /**
     * **ميرور نزل بأعمدة قديمة**: ما يتخدمش عشان التنزيل يعيد بناءه بأرقام العروض.
     * **بس في الوضع المحلي مفيش تنزيل خالص** (`warmup.ts`: البنود ما بتنسحبش في الوضع المحلي)، فلو
     * رفضناه هنا الميرور يضيع بلا بديل. القاعدة: نرفضه **بس** لما يكون فيه تنزيل ممكن.
     */
    if ((v as { schema?: string }).schema !== LINES_SCHEMA && !isLocalOnly()) return undefined;
    if (Number.isFinite(stamp)) parsedLines = { uid, savedAt: stamp, mirror: v };
    // بطاقة قديمة/ناقصة: تتصلّح من النص اللي اتقرا دلوقتي، فالنداء الجاي يبقى رخيص.
    if (!meta || !Number.isFinite(stamp) || meta.savedAt !== stamp) {
      if (Number.isFinite(stamp)) {
        void writeRawKey(LINES_META_KEY(uid), JSON.stringify({ savedAt: stamp, scope: scopeNow }));
      }
    }
    return v;
  } catch {
    return undefined;
  }
}

/** بطاقة الميرور: `savedAt` و`scope` بس، وبتتقرا في مللي ثانية بدل نص ٤١ ميجا. */
function readLinesMeta(text: string | null): { savedAt: number; scope: string } | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text) as { savedAt?: unknown; scope?: unknown };
    if (typeof v?.savedAt !== "number" || typeof v?.scope !== "string") return null;
    return { savedAt: v.savedAt, scope: v.scope };
  } catch {
    return null;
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
  token?: LinesToken,
): Promise<void> {
  const uid = userId ?? (await lastUser());
  if (!uid) return;
  const tk = token ?? linesToken(uid);
  const existing = await readLinesMirror(uid);
  if (!existing) {
    await writeLinesMirror(uid, rows, fromIso, tk);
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
  await writeLinesMirror(uid, all, from, tk);
}

async function deleteLinesIfScope(userId: string, scope: string): Promise<void> {
  const key = LINES_KEY(userId);
  const mine = (text: unknown) =>
    typeof text === "string" && text.includes(`"scope":${JSON.stringify(scope)}`);
  try {
    if (mine(localStorage.getItem(key))) localStorage.removeItem(key);
    // الأجزاء والعدّاد بيتشالوا مع السجل: عدّاد قديم كان بيرجّع نسخة ممسوحة.
    localStorage.removeItem(`${key}#count`);
    localStorage.removeItem(LINES_META_KEY(userId));
  } catch {
    /* nothing saved there */
  }
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      // One transaction: the check and the delete cannot have another write between them.
      const tx = db.transaction(DB_STORE, "readwrite");
      const store = tx.objectStore(DB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        if (mine(req.result)) store.delete(key);
      };
      // الأجزاء بتتشال برضه: من غير كده `#count` القديم بيعيد بناء نسخة اتمسحت.
      store.delete(`${key}#count`);
      // وبطاقة الميرور كمان، وإلا نداء بعد المسح يفتكر إن النسخة لسه موجودة.
      store.delete(LINES_META_KEY(userId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function writeLinesMirror(
  userId: string,
  rows: Invoice[],
  fromIso: string | null,
  token?: LinesToken,
): Promise<void> {
  if (!userId) return;
  const tk = token ?? linesToken(userId);
  // Rows fetched under another company or epoch, or before an invalidation, are dropped.
  if (tk.scope === null || tk.gen !== linesGeneration || tk.scope !== linesScopeKey(userId)) return;
  if (wiping) await wiping;
  if (tk.scope === null || tk.gen !== linesGeneration || tk.scope !== linesScopeKey(userId)) return;
  const snap: LinesMirror = { scope: tk.scope, rows, fromIso, savedAt: Date.now(), schema: LINES_SCHEMA } as LinesMirror;
  await writeLinesText(LINES_KEY(userId), JSON.stringify(snap));
  // البطاقة **بعد** الأجزاء: قراءة بعد كده بتعرف إن فيه نسخة بنفس التوقيع من غير ما تقراها.
  await writeRawKey(LINES_META_KEY(userId), JSON.stringify({ savedAt: snap.savedAt, scope: snap.scope }));
  if (tk.gen !== linesGeneration) {
    // An invalidation ran while this write was in flight: take back what just landed.
    parsedLines = null;
    // Only the record this write made: a newer write in the new scope shares the same key and stays.
    await deleteLinesIfScope(userId, snap.scope as string);
    return;
  }
  // The copy just written is the one every screen will read next: keep it parsed.
  parsedLines = { uid: userId, savedAt: snap.savedAt, mirror: snap };
}

/**
 * Invoice list without its lines (the lines are cached per invoice when opened).
 *
 * The result is kept per source list: a flush that finds the same list unchanged gets the same
 * array back, so it can tell there is nothing to write. Building a fresh one every time made every
 * navigation look like a change and rewrite the whole multi-megabyte copy.
 */
const slimmedLists = new WeakMap<Invoice[], Invoice[]>();
const alreadySlim = new WeakSet<Invoice[]>();

function slimInvoices(rows: Invoice[]): Invoice[] {
  // A list that came back from the device is already slim: slimming it again would hand back a new
  // array every time, and an unchanged list would look like a change to the flush.
  if (alreadySlim.has(rows)) return rows;
  const kept = slimmedLists.get(rows);
  if (kept) return kept;
  const out = rows.map((inv) => ({ ...inv, invoice_items: undefined }) as unknown as Invoice);
  slimmedLists.set(rows, out);
  alreadySlim.add(out);
  return out;
}

/**
 * Keeps the newest opened invoices' lines and drops the rest.
 *
 * The copy grows by one entry every time an invoice is opened, so by the end of a working day it is
 * bigger than it was at the start - and so is everything that walks it. A fixed number of recent
 * invoices is what the reports and a re-opened invoice actually need.
 */
/**
 * **الفواتير اللي المستخدم مسحها** (٢٦ ديسمبر ٢٠٢٦): الاتحاد ما يرجّعش فاتورة اتمسحت. بنقرا طابور
 * الكتابة على الجهاز ونشيل أي معرّف عليه عملية `invoice_delete`. الحذف الصريح هو الاستثناء الوحيد
 * لقاعدة «الكتابة من الكاش ما تنقصش اللي على الجهاز».
 */
function deletedInvoiceIds(userId: string): Set<string> {
  const out = new Set<string>();
  try {
    if (typeof localStorage === "undefined") return out;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith("oqueue-v2:")) continue;
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const rows = JSON.parse(raw) as Array<{ op?: string; args?: { id?: string } }>;
      for (const row of Array.isArray(rows) ? rows : []) {
        if (row?.op === "invoice_delete" && row.args?.id) out.add(String(row.args.id));
      }
    }
  } catch {
    /* الطابور مش مقروء: بنكمل بالاتحاد الكامل — الأهم ما نضيّعش فاتورة */
  }
  return out;
}

/** اتحاد صفوف بالـid: صفوف الجهاز اللي مش في القايمة الجديدة بتفضل (٢٦ ديسمبر ٢٠٢٦). */
function unionRowsById(previous: unknown, incoming: unknown[]): unknown[] {
  const have = new Set(incoming.map((r) => (r as { id?: string } | null)?.id).filter(Boolean));
  const kept = (Array.isArray(previous) ? previous : []).filter((r) => {
    const id = (r as { id?: string } | null)?.id;
    return !!id && !have.has(id);
  });
  return kept.length ? [...incoming, ...kept] : incoming;
}

function capInvoiceEntries(snap: OfflineSnapshot, now = Date.now()): string[] {
  const invoices = Object.keys(snap).filter((name) => name.startsWith("invoice:"));
  if (invoices.length <= INVOICE_ENTRY_LIMIT) return [];
  invoices.sort((a, b) => (snap[a]?.savedAt ?? 0) - (snap[b]?.savedAt ?? 0));
  // اللي اتكتب في الشهر الأخير ما بيتشالش — ممكن يكون ده المستند اللي لسه بيتعدّل أو ما اترفعش.
  const droppable = invoices.filter((name) => now - (snap[name]?.savedAt ?? 0) > INVOICE_ENTRY_KEEP_MS);
  const excess = invoices.length - INVOICE_ENTRY_LIMIT;
  const dropped = droppable.slice(0, excess);
  for (const name of dropped) delete (snap as Record<string, unknown>)[name];
  return dropped;
}

/** Mirrors tracked query results to the device as they change (debounced). Returns unsubscribe. */
export function persistOfflineCache(qc: QueryClient, userId: string): () => void {
  if (!userId) return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    void writeSnapshotNow(qc, userId);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      // The copy is 5.6MB on his data: writing it in the middle of a tap or a screen change is what
      // the app feels as heaviness. Idle time when the browser offers it, a plain turn of the loop
      // when it does not. The write still happens, just not while he is doing something.
      const ric = (globalThis as {
        requestIdleCallback?: (cb: () => void, options?: { timeout: number }) => number;
      }).requestIdleCallback;
      if (typeof ric === "function") ric(() => void writeSnapshotNow(qc, userId), { timeout: 2000 });
      else setTimeout(() => void writeSnapshotNow(qc, userId), 0);
    }, 600);
  };
  const unsub = qc.getQueryCache().subscribe(() => schedule());
  schedule();
  return () => {
    unsub();
    if (timer) clearTimeout(timer);
  };
}

/**
 * Writes the device copy now, without waiting for the debounce.
 *
 * The copy is written 600ms after the last query settles, so a phone that is killed - or taken out
 * of coverage - in that window has a filled cache and an empty device: the warm-up said «نزّلنا»
 * while nothing was on disk yet, and the next open offline found every list missing.
 */
export async function flushOfflineCache(qc: QueryClient, userId: string): Promise<void> {
  if (!userId) return;
  await writeSnapshotNow(qc, userId);
}

/**
 * **الوضع المحلي: الصف اللي على الجهاز ما بيتكتبش تاني** (٢٤ ديسمبر ٢٠٢٦، قياس التهنيج).
 *
 * `persistOfflineCache` بيتنادى مع أي تغيير في كاش الكويري — وده بيحصل عند **كل تنقلة**، لأن كل
 * كويري بيرجع قيمته (من الجهاز نفسه في الوضع المحلي). `writeSnapshotNow` كانت بعدها:
 * تقرا النسخة كلها (فك ١٣ ميجا) → تكتب ١١ قايمة تاني (منهم قايمة الـ١٠٨٣٧ فاتورة) → ترفع البصمة →
 * كاش القراءة يسقط → الشاشة اللي بعدها تفك الـ١٣ ميجا من جديد. ده كان أوضح أثر في البروفايل:
 * `onsuccess` بتاع offline-cache ٨٥٦ مللي + `garbage collector` ٦٨٧ مللي في تنقلة واحدة.
 *
 * في الوضع المحلي مفيش رد سيرفر يتكتب: اللي في الكاش جه من الجهاز. فبنسأل سؤال رخيص الأول —
 * الصفوف دي موجودة على الجهاز ولا لأ؟ (`getKey` بترجّع المفتاح من غير ما تفك القيمة). لو كلها
 * موجودة، مفيش أي كتابة ومفيش قراءة للنسخة أصلاً. الصفوف الناقصة (أول تعبئة، أو استرجاع) بتتكتب
 * زي الأول بالظبط.
 */
async function everyTrackedListOnDevice(db: IDBDatabase, prefix: string, qc: QueryClient): Promise<boolean> {
  const wanted: string[] = [];
  for (const q of qc.getQueryCache().getAll()) {
    const k = q.queryKey;
    if (!Array.isArray(k) || k.length === 0) continue;
    const base = String(k[0]);
    if (!isMirrored(base)) continue;
    if (q.state.status !== "success" || q.state.data === undefined) continue;
    if (isNotLoaded(base)) continue;
    wanted.push(offlineEntryName(k));
  }
  if (wanted.length === 0) return true;
  // كل اسم في معاملة لوحده: معاملة واحدة بتقفل لو ما بين النداءات `await`، والـ`getKey` ما بتفكش
  // القيمة فتكلفتها كام بايت.
  const found = await Promise.all(
    wanted.map(
      (name) =>
        new Promise<boolean>((resolve) => {
          try {
            const tx = db.transaction(DB_ENTRIES, "readonly");
            const req = tx.objectStore(DB_ENTRIES).getKey(prefix + name);
            req.onsuccess = () => resolve(req.result !== undefined && req.result !== null);
            req.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
          } catch {
            resolve(false);
          }
        }),
    ),
  );
  return found.every(Boolean);
}

async function writeSnapshotNow(qc: QueryClient, userId: string): Promise<void> {
  {
    await (async () => {
      /**
       * **الوضع المحلي ما يوقفش كتابة المرآة** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع على المنشور): سند قبض
       * ١ ج.م اتسجل، والمفاتيح `payments` و`invoices` اتكتبوا، لكن `payments:owner` و
       * `invoices_full:owner` و`invoices_recent:owner` و`home_summary` فضلوا على ٠١:٢٥.
       *
       * السبب: هنا — في الوضع المحلي، لو كل القوايم المتتبَّعة موجودة على الجهاز، الدالة كانت
       * **بترجع قبل ما تكتب أي حاجة** (بس بتسجّل آخر مستخدم). يعني أي مفتاح مش «قايمة أساسية»
       * (الملخصات، الأسماء المتخصّصة بالمستخدم) عمره ما بيتحدّث بعد أول تنزيل.
       *
       * الحماية الحقيقية موجودة جوه الحلقة: `previous.savedAt > savedAt ⇒ continue`، والاتحاد
       * بالـid، ومنع الكتابة الفاضية فوق قايمة مليانة. فالسكيب ده مش محتاج: بيتحوّل إلى
       * **«اقرأ النسخة وعدّي على اللي اتغيّر بس»** — نفس اللي بيحصل بره الوضع المحلي.
       */
      if (isLocalOnly()) await setLastUser(userId);
      // Merge into what is already saved: a list that is not currently loaded (or whose last
      // fetch failed) keeps its older entry instead of being dropped from the mirror.
      const snap = await currentSnapshot(userId);
      let changed = false;
      // The entries this pass really touched: those are the only ones written back.
      const names: string[] = [];
      for (const q of qc.getQueryCache().getAll()) {
        const k = q.queryKey;
        if (!Array.isArray(k) || k.length === 0) continue;
        const base = String(k[0]);
        if (!isMirrored(base)) continue;
        if (q.state.status !== "success" || q.state.data === undefined) continue;
        // A list that came back empty because the device had nothing for it is not a real list:
        // saving it would make the next start read "there is nothing" with no warning at all.
        if (isNotLoaded(base)) continue;
        // الاسم من دالة واحدة (`offlineEntryName`) — نفس اللي النسخة والاسترجاع بيقروا بيه.
        const name = offlineEntryName(k);
        // The stamp has to be the moment this data really came from the server. Stamping the
        // moment it was written said "just now" about a copy the server never answered for, so the
        // banner and the "last updated" line both claimed a freshness the device did not have.
        const served = servedSavedAt(base);
        let data =
          base === "invoices" && Array.isArray(q.state.data)
            ? slimInvoices(q.state.data as Invoice[])
            : q.state.data;
        const savedAt = served ?? (q.state.dataUpdatedAt || Date.now());
        /**
         * **الاتحاد بيقيس على اللي على الجهاز، مش على اللي في الرام** (٢٨ ديسمبر ٢٠٢٦، بوابة
         * المراجعة: بعد فتح كشف الحساب، `invoices` بقت ٥٠٠ ثم ٥٠٠ بعد إعادة التشغيل).
         *
         * `snap` هو نسخة الرام، وبتتحمّل جزئيًا عند البدء (hydration خفيف). فلو الاسم مش موجود فيه،
         * `previous` بيبقى `undefined` والاتحاد **بيتخطّى** — والكتابة بتحط القايمة الجديدة زي ما هي،
         * حتى لو على الجهاز ألف صف. دلوقتي: لو مش في الرام، بنقراه من المخزن.
         */
        let previous = snap[name];
        if (previous === undefined) {
          const stored = await readSavedEntryNamed<unknown>(userId, name).catch(() => undefined);
          if (stored && Array.isArray(stored.data)) {
            previous = { data: stored.data, savedAt: stored.savedAt } as OfflineEntry;
          }
        }
        /**
         * **السند اللي على الجهاز ما بيتشالش بقايمة ناقصة** (٢٦ ديسمبر ٢٠٢٦، مينا: «بحفظ السند
         * ويقول اتحفظ، وأرجع ألاقيه مش موجود»).
         *
         * القايمة دي بتيجي من كاش الكويري، والكاش ممكن يكون لسه ما شافش السند (قراءة قديمة، أو
         * إبطال ما لحقش). قبل كده كانت الحماية مربوطة بـ`sync !== "sent"` — فأول ما السند يتعلّم
         * «مترفع» بيخرج من الحماية، والكتابة الجاية تمسحه من الجهاز.
         * القاعدة دلوقتي: **اتحاد بالـid**. أي صف على الجهاز مش موجود في القايمة **يفضل** — إلا لو
         * جه طلب حذف صريح (البرنامج ما بيمسحش سندات؛ بيلغي شيك ويسجّل الحالة).
         */
        /**
         * **مفيش فلتر `sent` هنا** (٣١ ديسمبر ٢٠٢٦، قرار الوالد): قاعدة ٢٦ ديسمبر — أي صف على
         * الجهاز مش موجود في القايمة يفضل لحد ما يتمسح بالقصد — هي اللي بتحكم. كان قبلها فلتر
         * `unsyncedPaymentIds`/`keepUnsynced` بيتحسب وبعدين الاتحاد بيرجّع كل حاجة، فكان بيبان
         * كأنه حارس وهو مش شغال. الحارس دلوقتي هو الاتحاد نفسه.
         */
        if (Array.isArray(data) && (base === "payments" || base === "party_payments")) {
          data = unionRowsById(previous?.data, data as unknown[]);
        }
        /**
         * **الكتابة من الكاش ما تنقصش اللي على الجهاز أبدًا** (٢٦ ديسمبر ٢٠٢٦، مينا: «في فواتير
         * مش موجودة»).
         *
         * القايمة في الكاش ممكن تكون **جزئية**: صفحة، أو مقصوصة بفلتر فرع/مندوب. كتابتها فوق مرآة
         * الجهاز كانت بتحط الجزئية مكان الكاملة، والفواتير تختفي من القايمة — ومن الأربع أسماء
         * كلهم، فالاتحاد في `invoicesForScreen` كمان بيطلع ناقص. القاعدة دلوقتي:
         * **اتحاد بالـid** لأسماء الفواتير والسندات، و**أي قايمة** الجديد منها أقل من الموجود على
         * الجهاز ما تنقصهوش. الاستثناء الوحيد: معرّف عليه حذف صريح في الطابور.
         */
        if (Array.isArray(data) && Array.isArray(previous?.data)) {
          const incoming = data as unknown[];
          const kept = previous!.data as unknown[];
          const unionAlways =
            base.startsWith("invoices") || base === "payments" || base === "party_payments";
          if (unionAlways || incoming.length < kept.length) {
            const deleted = base.startsWith("invoices") ? deletedInvoiceIds(userId) : new Set<string>();
            const alive = kept.filter((r) => !deleted.has(String((r as { id?: string } | null)?.id ?? "")));
            data = unionRowsById(alive, incoming);
          }
        }
        /**
         * **الجهاز أحدث من الكاش ⇒ الكاش ما بيكتبش فوقه.** القايمة اللي في الكاش ممكن تكون من
         * قبل حفظ/تعديل، وكتابتها بترجّع الصف القديم مكان الجديد.
         */
        if (previous && Number(previous.savedAt) > Number(savedAt)) continue;
        // A screen that only re-read what the device already had writes nothing. Rewriting the
        // whole copy after every visit is what made moving between screens heavy.
        if (previous && previous.data === data && previous.savedAt === savedAt) continue;
        // An empty answer never replaces a list the device already has. A link that drops mid-read
        // answers "nothing", and writing that over ten thousand saved lines is how the screen came
        // to say «٠ من ١٠٦٦٧» while the download was still running.
        if (
          Array.isArray(data) &&
          data.length === 0 &&
          Array.isArray(previous?.data) &&
          (previous?.data as unknown[]).length > 0
        )
          continue;
        snap[name] = { data, savedAt, queryKey: k.map((part) => String(part)) };
        names.push(name);
        changed = true;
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
          const savedAt = q.state.dataUpdatedAt || Date.now();
          const previous = snap[`invoice:${k[1]}`];
          if (previous && previous.data === q.state.data && previous.savedAt === savedAt) continue;
          // صف المستند على الجهاز أحدث من نسخة الكاش: التعديل اللي اتكتب ما بيتمسحش.
          if (previous && Number(previous.savedAt) > Number(savedAt)) continue;
          snap[`invoice:${k[1]}`] = { data: q.state.data, savedAt };
          names.push(`invoice:${k[1]}`);
          changed = true;
        }
      }
      // Nothing new on the device: the copy it has is already what the screens are showing.
      const dropped = capInvoiceEntries(snap);
      if (!changed && dropped.length === 0) {
        await setLastUser(userId);
        return;
      }
      await writeEntries(userId, snap, names, dropped);
      await setLastUser(userId);
    })();
  }
}

/**
 * Throws away everything this device saved for this user: the mirrored lists, the invoice lines
 * kept for the reports, and the "last live" stamp. Everything in there came from the server and can
 * be downloaded again. Nothing that exists only on the device lives here: queued invoices, queued
 * writes and their receipt photos are kept elsewhere, and the caller refuses to run while any exist.
 */
/**
 * **استنى مسح المرآة الفعلي** (٢٥ ديسمبر ٢٠٢٦): `clearOfflineMirror` بتمسح سجلات IndexedDB في
 * الخلفية، و«حذف بياناتي» كانت بترجع وتقول خلص والمسح لسه ما نزلش — أو ما نزلش خالص.
 */
export async function settleMirrorWipe(): Promise<void> {
  if (wiping) await wiping;
}

/**
 * **كل نُسخ الجهاز المحلية** (٢٥ ديسمبر ٢٠٢٦). الجهاز الواحد قدر يكون فيه أكتر من معرّف محلي
 * (قبل إصلاح المعرّف الثابت)، والحذف بيمسح النطاق الحالي بس — فالفواتير القديمة كانت تفضل.
 * الدالة دي بتمسح سجلات كل معرّف `local-…` على الجهاز، وبرجّع عدد السجلات اللي اتشالت.
 */
export async function wipeAllLocalScopes(): Promise<number> {
  const db = await openDb();
  if (!db) return 0;
  const prefix = `${VERSION}:u:local-`;
  let count = 0;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction([DB_ENTRIES, DB_META], "readwrite");
      const req = tx.objectStore(DB_ENTRIES).openCursor(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        cursor.delete();
        count += 1;
        cursor.continue();
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
  entryCache.clear();
  snapshotCache = null;
  parsedLines = null;
  forgetInvoiceDocuments();
  return count;
}

export function clearOfflineMirror(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(offlineStorageKey(userId));
    localStorage.removeItem(LINES_KEY(userId));
    localStorage.removeItem(LINES_META_KEY(userId));
    localStorage.removeItem(LAST_LIVE_KEY);
  } catch {
    // Storage disabled: nothing was saved in the first place.
  }
  snapshotCache = null;
  parsedLines = null;
  entryCache.clear();
  forgetInvoiceDocuments();
  linesGeneration++;
  bumpLinesNonce(userId);
  lastLiveAt = 0;
  // The records go asynchronously, and a read waits for the wipe rather than seeing half of it.
  const previous = wiping ?? Promise.resolve();
  wiping = previous
    .then(async () => {
      const db = await openDb();
      if (!db) return;
      await entriesWipe(db, entryPrefix(userId));
      await blobDelete(db, userKey(userId));
      await blobDelete(db, LINES_KEY(userId));
      await blobDelete(db, LINES_META_KEY(userId));
    })
    .finally(() => {
      wiping = null;
    });
}

/**
 * Forgets everything this session remembered about the copy: the parsed copy, which lists came
 * from the device, which have nothing saved, and whether the link was down. For tests only - the
 * app wants all of it to survive between screens, which is the point of the whole file.
 */
export function resetOfflineCacheForTests(): void {
  snapshotCache = null;
  entryCache.clear();
  servedCopies.clear();
  servedCopiesList = null;
  notLoaded.clear();
  cappedFirstPaint.clear();
  linkDownUntil = 0;
  linkDownListeners.clear();
  liveAttempts.clear();
}

/**
 * «مفيش نت دلوقتي» — **بما فيهم «متصل والنت ميت»**.
 *
 * `navigator.onLine` بيفضل true على شبكة موجودة ومش بتوصل (واي فاي بلا إنترنت، بيانات مقطوعة من
 * المزوّد). في الحالة دي الشاشة كانت بتحاول الشبكة الأول وتستنى المهلة قبل ما ترجع للجهاز — وده
 * بالظبط اللي مينا بيحسّه «تقيل مع النت». دلوقتي: لو آخر محاولة فشلت في آخر ٢٠ ثانية
 * (`linkIsDown`)، الشاشة بتاخد نسخة الجهاز على طول من غير ما تستنى.
 */
/** للاختبارات: بيسجّل إن رابط الشبكة وقع دلوقتي (نفس اللي بيحصل بعد فشل قراءة). */
export function noteLinkDownForTests(): void {
  linkDown();
}

export function isOfflineNow(): boolean {
  if (typeof navigator === "undefined") return false;
  return !navigator.onLine || linkIsDown();
}

/**
 * **الوضع المحلي = أوفلاين في القراءة** (٢٠ ديسمبر ٢٠٢٦، مينا: شاشة وقفت على «النت بطيء — لسه
 * بنحاول» في برنامج محلي بالكامل).
 *
 * في الشركة ذات المستخدم الواحد مفيش سيرفر يتسأل، لكن `navigator.onLine` بيفضل true، فكل قراءة
 * مالهاش نسخة محفوظة كانت بتستنى الشبكة (وبعدها تقول «النت بطيء») بدل ما تقرا من التخزين على طول.
 * الدالة دي بتسأل: نتكلم مع السيرفر دلوقتي؟ لو لأ، القراءة بتاخد نسخة الجهاز فورًا.
 */
function serverReadable(): boolean {
  return mayPush() && isOfflineNow();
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
 * "مفيش فواتير" while the invoices are simply not downloaded is the worst of them. Every key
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

export function markNotLoaded(key: string): void {
  if (notLoaded.has(key)) return;
  notLoaded.add(key);
  notLoadedVersion += 1;
  for (const listener of notLoadedListeners) listener();
}

export function markListLoaded(key: string): void {
  clearNotLoaded(key);
}

export function clearNotLoaded(key: string): void {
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


/** القوايم اللي بتتكتب مرة بالاسم المجرّد ومرة باللاحقة (`invoices` / `invoices:owner`). */
const SCOPED_LIST_KEYS = new Set(["invoices", "invoices_page", "payments", "party_invoices"]);

/**
 * اتحاد النسخة المجرّدة مع أحدث نسخة باللاحقة، بالمعرّف. بيرجّع `undefined` لو مفيش نسخة باللاحقة.
 */
async function unionWithScopedCopy(
  key: string,
  bare: Array<Record<string, unknown>>,
): Promise<Array<Record<string, unknown>> | undefined> {
  const userId = storedUserId() ?? (await lastUser());
  const db = userId ? await openDb() : null;
  if (!db || !userId) return undefined;
  const scoped = await newestEntryWithPrefix(db, entryPrefix(userId) + `${key}:`).catch(() => undefined);
  const rows = scoped && Array.isArray(scoped.data) ? (scoped.data as Array<Record<string, unknown>>) : undefined;
  if (!rows || rows.length === 0) return undefined;
  const seen = new Set<string>();
  const out: Array<Record<string, unknown>> = [];
  for (const row of [...rows, ...bare]) {
    const id = String(row?.["id"] ?? "");
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    out.push(row);
  }
  const at = (r: Record<string, unknown>) => String(r?.["created_at"] ?? "");
  out.sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
  return out;
}

/** The saved copy for key with the time it was saved. */
async function readCopy<T>(key: OfflineKey, exactName?: string): Promise<{ data: T; savedAt: number } | undefined> {
  // One party's own rows are saved under their own name. They are read by that name first: the
  // company-wide list is the wrong answer for a party whose rows the phone has never downloaded.
  // Each name is one record on the device, so each of these is one read — the rest of the copy is
  // never deserialized to answer for one list.
  if (exactName) {
    const exact = await readEntryNamed<T>(exactName).catch(() => undefined);
    if (exact) return exact;
  }
  const own = await readEntryNamed<T>(key).catch(() => undefined);
  if (own) {
    /**
     * **فضاءين مفاتيح لنفس القايمة** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع على vc364: `invoices` فيها صف
     * واحد و`invoices:owner` فيها اتنين، و`invoices_page` واحد و`invoices_page:300:owner` اتنين).
     *
     * الـpersister بيكتب على الاسم باللاحقة (`invoices:owner`)، وبعض الكتابات بتحط الاسم المجرّد
     * (`invoices`). القراءة كانت بتاخد المجرّد بس ⇒ الشاشة تعرض مستند واحد والبيانات موجودة.
     * القاعدة هنا: القايمة بتتقرا **اتحاد** الاتنين، والاتحاد بيتكتب على المجرّد (ترحيل)، فالمستخدم
     * اللي عنده بيانات على المجرّد ما يخسرهاش.
     */
    if (SCOPED_LIST_KEYS.has(key) && Array.isArray(own.data)) {
      const union = await unionWithScopedCopy(key, own.data as Array<Record<string, unknown>>);
      if (union && union.length > (own.data as unknown[]).length) {
        /**
         * **الترحيل ما يكتبش تحت مفتاح فاضي** (٢٧ ديسمبر ٢٠٢٦): من غير مستخدم على الجهاز مفيش مالك
         * للنسخة، والكتابة تحت `""` بتعمل نسخة محدش بيقراها. الاتحاد بيتعرض من الذاكرة، والكتابة
         * بتستنى أول قراءة بمستخدم معروف.
         */
        const owner = storedUserId();
        if (owner) void writeOfflineEntryOnly(owner, key, { data: union, savedAt: Date.now() }).catch(() => undefined);
        return { data: union as unknown as T, savedAt: Date.now() };
      }
    }
    return own;
  }
  // A list keyed with a parameter is stored as `invoices_page:300`: any saved copy of it will do.
  const userId = storedUserId() ?? (await lastUser());
  const db = userId ? await openDb() : null;
  if (db && userId) {
    const best = await newestEntryWithPrefix(db, entryPrefix(userId) + `${key}:`);
    if (best) return { data: best.data as T, savedAt: best.savedAt };
  }
  return undefined;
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
 * قد إيه بنستنى السيرفر لما النسخة المحفوظة موجودة قبل ما نرسم منها.
 *
 * كان ٨٠٠ مللي، وده كان أطول حاجة في فتح أي شاشة: القياس أوفلاين على الرئيسية (شاشة خفيفة)
 * ١٢٠١ مللي، منها ~٨٠٠ انتظار والطلب نفسه فاشل في أول ١٠٠ مللي. الطلب اللي مش بيرد في ٢٠٠ مللي
 * على شبكة الموبايل مش هيرد في ٨٠٠ كمان، والنسخة المحفوظة هي الأصل في البرنامج ده (كل شاشة
 * بتقرا منها الأول والسيرفر بيصحّح بعدها) — فالانتظار الطويل كان بيدفع تمنه كل مرة من غير فايدة
 * (Mena، 16 ديسمبر 2026). اللي بعده بياخد ٨٠٠ مللي، والمهلة الكاملة للقراءات اللي مالهاش نسخة.
 */
const COPY_FIRST_WAIT_MS = 200;
/**
 * **سقف انتظار الشبكة على مسار الفتح** (٢٥ ديسمبر ٢٠٢٦، vc282 — قاعدة مينا: «البرنامج يفتح من
 * بيانات التليفون على طول»). أي قراءة شاشة كانت بتستنى `NETWORK_WAIT_MS` (٤ ثواني) أو
 * `FIGURE_WAIT_MS` (١٥ ثانية) قبل ما ترسم — والنتيجة شاشة بيضا وسطر «النت بطيء — لسه بنحاول».
 * الشاشة بترسم من اللي على الجهاز بعد ٣٠٠ مللي بالكتير، والقراءة بتكمّل في الخلفية.
 * القراءة اللي مش على مسار الفتح (التنزيل و`strictOnline`) مابتتلمسش.
 */
const OPEN_PATH_WAIT_MS = 300;

/**
 * Whether the link itself is down, as opposed to the phone believing it is online.
 *
 * A phone on Wi-Fi with no internet, or on a dead route, says it is online and then no request ever
 * answers. Every screen sat on its whole deadline before showing the device copy - 4 seconds for a
 * list, 15 for a figure - and the next screen paid the same price again. One failure is enough to
 * know: the other reads on that screen stop waiting at once and answer from the device, and the
 * next live attempt happens a few seconds later instead of on every screen.
 */
const LINK_DOWN_MS = 20_000;

/**
 * How long a read may take while the link is known to be down.
 *
 * Not zero: the server may have come back, and a screen that never asks would keep showing an old
 * copy with no way to find out. Not the full deadline either: that is the four seconds (fifteen for
 * a figure) every screen was paying on a link that was not carrying anything.
 */
const LINK_RETRY_WAIT_MS = 900;

/**
 * How long a read may wait while the phone is filling itself.
 *
 * The ordinary deadline is four seconds — right for a screen that has a copy to fall back on, and
 * impossible for a download on a 6 KB/s link: one page of a thousand customers is about 200 KB, so
 * every attempt lost the deadline, fell back to a copy that did not exist, and was counted as a
 * failed step. The phone then retried forever and the list never arrived (Mena, 14 December 2026).
 */
export const DOWNLOAD_WAIT_MS = 120_000;

/**
 * How long a read **with no deadline** may go without an answer at all.
 *
 * The invoices and the vouchers are downloaded with no deadline on purpose: a short deadline on a
 * slow link is what left the phone holding a list that stopped halfway, and a short list is a wrong
 * balance (P47). But «no deadline» was also «no end»: a Wi-Fi that reports itself up and carries
 * nothing left the read waiting for ever — the queue, the retry and every figure behind it, with
 * nothing on the screen to say so (Mena's offline measurement, 18 December 2026).
 *
 * This is a **stall** window on one attempt, not a deadline on the list: one page may take this long
 * on a 6 KB/s link (200 KB at 6 KB/s is about 33 seconds), and the attempt is abandoned only when
 * nothing at all comes back for two minutes. The pages that did arrive stay saved, and the next
 * attempt resumes from them — so a slow link still finishes, and a dead one stops waiting.
 */
export const NO_DEADLINE_STALL_MS = DOWNLOAD_WAIT_MS;
let downloadMode = false;

/** Set while the warm-up walk is running; a read that is part of it is allowed to take its time. */
export function setDownloadMode(on: boolean): void {
  downloadMode = on;
}

/**
 * **مفاتيح دورة التنزيل** (٢٠ ديسمبر ٢٠٢٦): وضع التنزيل كان بيمدّد مهلة **كل** قراءة في البرنامج
 * لـ١٢٠ ثانية، فشاشة بتفتح وهو شغّال كانت تستنى الإجابة الحقيقية بدل ما تاخد نسختها من الجهاز في
 * ٢٠٠ مللي — والنتيجة spinner ١٠-١٥ دقيقة. دلوقتي التمديد للقراءات اللي هي **جزء من الدورة** بس.
 */
/**
 * **مين بيقرا المفتاح ده دلوقتي؟** (٢٠ ديسمبر ٢٠٢٦)
 *
 * التمييز لازم يكون لكل نداء، مش علم عام بيتحفظ عبر `await`: العلم العام كان بيخلّي أي قراءة
 * (حتى قراءة شاشة لمفتاح مش في الدورة) تاخد مهلة ١٢٠ ثانية طول ما أي عامل جوه `ensure`.
 *
 * القاعدة: **شاشة مفتوحة مستنية على المفتاح (observers > 0) ⇒ مهلتها العادية. صفر مستمعين ⇒
 * `ensureQueryData` بتاع الدورة** (اللي ما بيعملش observer) وليه مهلة التنزيل الطويلة.
 */
let walkClient: {
  getQueryCache: () => {
    find: (o: { queryKey: string[] }) =>
      | { getObserversCount: () => number; state?: { data?: unknown } }
      | undefined;
  };
} | null = null;
export function setWalkClient(client: unknown): void {
  walkClient = (client ?? null) as typeof walkClient;
}

/**
 * القراءة دي تاخد مهلة التنزيل الطويلة؟
 *
 * القاعدة: **مفيش حاجة على الجهاز تخدم بيها** ⇒ مهلتها الطويلة، سواء شاشة مستنية أو الدورة.
 * فيه نسخة على الجهاز ⇒ الشاشة تاخد نسختها في ٢٠٠ مللي زي العادي.
 *
 * قبل كده كان المعيار «فيه مستمع؟»: قايمة مالهاش نسخة والشاشة مستنياها (الفريق، التنبيهات) كانت
 * تاخد مهلة الشاشة القصيرة، تفشل على ٦ كيلو/ث، وتتحسب ناقصة ⇒ الدورة تتعاد كل ٥ دقايق للأبد.
 */
export function isWalkRead(key: string): boolean {
  try {
    const query = walkClient?.getQueryCache().find({ queryKey: [key] });
    const observers = query?.getObserversCount() ?? 0;
    /**
     * **`state.data` مش دليل على وجود نسخة**: القراءة الفاشلة بترجّع fallback (`{me:null,members:[]}`)
     * وهو truthy، فمن المحاولة التانية `team` كانت تتحسب «عندها نسخة» ⇒ مهلة ٤ ثواني ⇒ تفشل على
     * ٦ كيلو/ث ⇒ تتحسب ناقصة ⇒ الدورة تتعاد للأبد. `isNotLoaded` هي اللي بتجاوب السؤال ده بالظبط:
     * true لما مفيش حاجة حقيقية على الجهاز، وبتتطفي على إجابة حقيقية أو نسخة بتخدم.
     */
    return observers === 0 || isNotLoaded(key);
  } catch {
    return true;
  }
}

export function downloadModeOn(): boolean {
  return downloadMode;
}

let linkDownUntil = 0;

function linkIsDown(): boolean {
  return Date.now() < linkDownUntil;
}

/**
 * للحارس فقط: «الرابط ساقط» حالة على مستوى الموديول، فحارس بيمرّ بقراءة بمهلة قصيرة بيخلّي
 * القراءة اللي بعده تتوقع رابط ميت. في البرنامج ده صح (رابط واحد للجهاز كله)، وفي الحارس لازم
 * كل حالة تبدأ من غير وراثة.
 */
export function resetLinkDownForTests(): void {
  linkDownUntil = 0;
}

/**
 * Stops the other reads **waiting** on the same dead link: they answer from the device now.
 *
 * **بيوقف الانتظار، ومش بيلغي الطلبات** (١٩ ديسمبر ٢٠٢٦). كان بيلغي كل `liveAttempts`، وكل قراءة
 * ملغية كانت ترمي `AbortError` ⇒ `isNetworkFailure` تقول «شبكة ساقطة» ⇒ `linkDown` تاني ⇒ تلغي
 * اللي بعدها، والحالة تغذّي نفسها: الرابط يفضل «ساقط» ٢٠ ثانية والقراءات تتلغي ورا بعضها،
 * وقايمة الأصناف ترجع فاضية والصنف موجود على السيرفر. اللي بيوقف الانتظار هو `linkDownListeners`
 * تحت — كل قراءة شغالة بتحط مستمع، وأول ما الرابط يسقط بتاخد نسخة الجهاز فورًا من غير ما تلغي
 * الطلب: الطلب يكمل في الخلفية، ولو النت رجع الكاش بيتحدّث لوحده.
 */
function linkDown(): void {
  linkDownUntil = Date.now() + LINK_DOWN_MS;
  for (const fire of [...linkDownListeners]) fire();
}

/** The link answered: it is not down any more. */
function linkUp(): void {
  linkDownUntil = 0;
}

/**
 * Something to wait on that fires the moment the link is proven down.
 *
 * Aborting the request only stops the waiting when the request listens for the abort: a database
 * function called through the client never sees that signal, so a figure read sat on its own
 * fifteen-second deadline while the lists beside it had already given up at four. This ends the
 * waiting whatever the request does with the signal.
 */
const linkDownListeners = new Set<() => void>();

function linkDownSignal(): { promise: Promise<null>; stop: () => void } {
  let fire: (() => void) | null = null;
  const promise = new Promise<null>((resolve) => {
    fire = () => {
      if (fire) linkDownListeners.delete(fire);
      resolve(null);
    };
    linkDownListeners.add(fire);
  });
  return {
    promise,
    stop: () => {
      if (fire) linkDownListeners.delete(fire);
    },
  };
}

if (typeof window !== "undefined") {
  // A phone that comes back onto a network should try the server again straight away.
  window.addEventListener("online", () => linkUp());
}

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
  /** The saved copy of this exact list, when it is stored under its own name. */
  exactName?: string,
  /**
   * While the phone is online, a read that fails must fail: the caller retries it and the screen
   * says it is still coming. Serving yesterday's copy instead is how a list that stopped halfway
   * looked like a finished one — 981 invoices with lines out of 10,667, in a backup that was then
   * handed over as if it were whole.
   */
  strictOnline = false,
): Promise<T> {
  const saved = async (): Promise<T | undefined> => {
    const copy = await readCopy<T>(key, exactName);
    if (copy) {
      markServed(key, copy.savedAt);
      clearNotLoaded(key);
      return copy.data;
    }
    return undefined;
  };
  /**
   * **«مش عارف» زي «محلي» في القراءة** (٢٤ ديسمبر ٢٠٢٦، vc261): الوضع الافتراضي `unknown` لحد ما الشل
   * يعلن قرار الشركة، و`isLocalOnly()` بترجّع false فيها — فالشاشة كانت بتعمل طلب شبكة على جهاز
   * محلي بالكامل، تستناه، وتقول «النت بطيء — لسه بنحاول» قبل ما ترجع لنسخة الجهاز. أي وضع مش
   * `sync` معناها مفيش سيرفر يتسأل: نقرا من الجهاز على طول.
   */
  if (isOfflineNow() || !mayPush()) {
    // Offline (or a company with no server to read from): do not wait on a request that cannot
    // finish. Use the saved copy, else the empty value.
    const copy = await saved();
    if (copy !== undefined) return copy;
    if (empty !== undefined) {
      markNotLoaded(key);
      return empty;
    }
  }
  // النسخة المحفوظة موجودة؟ يبقى الشاشة ما تستناش السيرفر دقايق قبل أول رسم: بنستنى ٨٠٠ مللي
  // وبعدها بنرسم من النسخة، والقراءة بتكمّل في الخلفية. من غير كده، على شبكة ميتة أو بطيئة، كل
  // شاشة كانت بتقعد ~٤ ثواني (الفواتير أوفلاين كانت ٤.٨ ثانية) قبل ما تعرض أي حاجة.
  const earlyCopy = await readCopy<T>(key, exactName).catch(() => undefined);
  // النسخة موجودة: سقف الانتظار ٨٠٠ مللي لكل قراءة، مش بس اللي من غير مهلة. من غير كده أي قراءة
  // بمهلة ٤ ثواني كانت بتقعد تستنى السيرفر على شبكة ميتة قبل ما ترسم من النسخة (الفواتير أوفلاين
  // كانت ٤.٩ ثانية وأونلاين ٠.٩).
  const openPath = !downloadMode && !strictOnline;
  const baseBudget = openPath ? Math.min(waitMs, OPEN_PATH_WAIT_MS) : waitMs;
  const copyFirstBudget = earlyCopy ? Math.min(baseBudget === 0 ? COPY_FIRST_WAIT_MS : baseBudget, COPY_FIRST_WAIT_MS) : baseBudget;
  // A list with nothing saved on the device is «not on the phone» from the moment the read starts,
  // not only once it has failed (P57): the notice the screens show has to stay up while the download
  // is still running, instead of appearing only after it gave up. It comes down on a real answer,
  // below, and when a saved copy is served in its place.
  if (empty !== undefined && !earlyCopy) markNotLoaded(key);
  const controller = new AbortController();
  // أثناء التنزيل ممنوع نلغي المحاولة الشغالة: شاشة بتفتح أو كويري بيتعمل له refetch كان بيبعت
  // قراءة تانية لنفس القايمة فيلغي التنزيل — وده اللي كان بيرجّع CancelledError في نص الخطوات.
  if (!downloadMode) liveAttempts.get(key)?.abort();
  liveAttempts.set(key, controller);
  // One line per read the download starts, so a step that fires ten of them is visible.
  noteDownloadRequest();
  try {
    // A connection that reports itself up but carries nothing leaves the request hanging, so every
    // read gets a deadline and the saved copy answers when it passes. The request is cancelled as
    // it is abandoned: nobody is waiting for those pages any more.
    const down = linkDownSignal();
    // The link was proven dead a moment ago: still ask, but do not make this screen wait the whole
    // deadline to find out the same thing.
    // التمديد للقراءة اللي جوه الدورة بس؛ قراءة شاشة بتاخد نسختها بمهلتها العادية.
    const budget = downloadMode && isWalkRead(key) ? Math.max(copyFirstBudget, DOWNLOAD_WAIT_MS) : copyFirstBudget;
    // الجهاز عارف إنه أوفلاين: ما نستناش ٩٠٠ مللي عشان نتأكد من حاجة معروفة. النسخة بترد فورًا
    // والطلب بيكمل في الخلفية (abortOnDeadline=false) — لو النت رجع، الكاش بيتحدّث لوحده.
    const knownOffline = typeof navigator !== "undefined" && navigator.onLine === false;
    const deadline = knownOffline ? 0 : linkIsDown() ? Math.min(budget, LINK_RETRY_WAIT_MS) : budget;
    let live: T | null;
    try {
      live =
        copyFirstBudget > 0
          ? await Promise.race([
              withDeadlineAbort(fn, deadline, controller, !knownOffline && !earlyCopy && !downloadMode),
              down.promise,
            ])
          : // No deadline on the list, but a stall window on the attempt: a link that carries nothing
            // must not hold the read for ever (P57). What arrived is kept, and the next attempt
            // resumes from it.
            await Promise.race([
              withDeadlineAbort(fn, NO_DEADLINE_STALL_MS, controller, true),
              down.promise,
            ]);
    } finally {
      down.stop();
    }
    if (live === null) {
      traceOpen(`read:${key}`, `deadline ${deadline}ms`);
      // The deadline passed with nothing back: the link is down, not just this list.
      linkDown();
      if (strictOnline && !isOfflineNow()) throw new NeedsConnectionError();
      const copy = await saved();
      if (copy !== undefined) return copy;
      if (empty !== undefined) {
        markNotLoaded(key);
        return empty;
      }
      throw new NeedsConnectionError();
    }
    linkUp();
    traceOpen(`read:${key}`, `live after ${deadline}ms`);
    clearServed(key);
    clearNotLoaded(key);
    markLive();
    return live;
  } catch (e) {
    // A request that never reached the server (or was cancelled by the link going down) says the
    // link is down. A refusal by the server carries a code and says nothing about the link.
    if (isNetworkFailure(e)) linkDown();
    if (strictOnline && !isOfflineNow()) throw e;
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
/**
 * القايمة دي جه ردها من السيرفر (مزامنة فرق): تتعلّم إنها لايف، والعلامة «من نسخة محفوظة» تتشال —
 * من غير ما نمسح نسخة الجهاز.
 */
export function markListLive(key: OfflineKey): void {
  clearServed(key);
  clearNotLoaded(key);
  markLive();
}

export function recordCopyFreshness(userId: string, epoch: string | null): void {
  const stored = storedDataEpoch(userId);
  copyProvablyCurrent = epoch ? stored === epoch : stored !== null;
}

let copyProvablyCurrent = false;

/**
 * The epoch check for this start has not answered yet.
 *
 * The copy is on the screen before the check runs, so for those first moments it is a copy of
 * unknown standing: the rows are the device's, and a figure that needs the epoch to be right must
 * say «—» instead of printing a number nobody has confirmed.
 */
let copyCheckPending = false;

export function markCopyCheckPending(pending: boolean): void {
  copyCheckPending = pending;
}

export function savedCopyProvablyCurrent(): boolean {
  return !copyCheckPending && copyProvablyCurrent;
}
