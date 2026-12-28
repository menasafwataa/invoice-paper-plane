/**
 * **ترحيل من المخزن القديم مرة واحدة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * القديم بيخزّن **قوايم** بأسماء (`invoices`، `invoice_items`، `payments` …) في `mandoob-offline`
 * / `entries`. الترحيل بيقراها ويحوّلها لصفوف بالمعرّف في المخزن الجديد، **وما بيمسحش القديم** —
 * فلو الترحيل قطع في النص، الشاشات لسه بتقرا من القديم، والمحاولة الجديدة تكمّل.
 */
import { get, put } from "./records";
import { openStore, LISTS, META, listKey, tx } from "./db";

const DONE_KEY = "migrated-v1";
const LEGACY_DB = "mandoob-offline";
const LEGACY_STORE = "entries";

/** الأسماء القديمة اللي ليها كيان في المخزن الجديد. */
const LEGACY_TABLES: Array<{ name: string; entity: string }> = [
  { name: "invoices", entity: "invoices" },
  { name: "invoices_recent", entity: "invoices" },
  { name: "invoice_items", entity: "invoice_items" },
  { name: "payments", entity: "payments" },
  { name: "stock_movements", entity: "stock_movements" },
  { name: "products", entity: "products" },
  { name: "customers", entity: "customers" },
  { name: "suppliers", entity: "suppliers" },
];

export interface MigrateReport {
  ran: boolean;
  entities: Array<{ entity: string; read: number; written: number }>;
}

async function readLegacy(name: string): Promise<Array<{ id?: string | null }>> {
  if (typeof indexedDB === "undefined") return [];
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(LEGACY_DB);
    } catch {
      resolve(null);
      return;
    }
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  if (!db || !db.objectStoreNames.contains(LEGACY_STORE)) return [];
  const keys = await new Promise<string[]>((resolve) => {
    const r = db.transaction(LEGACY_STORE, "readonly").objectStore(LEGACY_STORE).getAllKeys();
    r.onsuccess = () => resolve((r.result ?? []).map(String));
    r.onerror = () => resolve([]);
  });
  const out: Array<{ id?: string | null }> = [];
  for (const key of keys) {
    if (!new RegExp(`\\|${name}$`).test(key)) continue;
    const row = await new Promise<{ data?: unknown } | null>((resolve) => {
      const r = db.transaction(LEGACY_STORE, "readonly").objectStore(LEGACY_STORE).get(key);
      r.onsuccess = () => resolve((r.result as { data?: unknown } | undefined) ?? null);
      r.onerror = () => resolve(null);
    });
    const data = row?.data;
    if (Array.isArray(data)) out.push(...(data as Array<{ id?: string | null }>));
  }
  db.close();
  return out;
}

async function done(): Promise<boolean> {
  const db = await openStore();
  if (!db) return true;
  const flag = await tx<{ key: string }>(db, [META], "readonly", (t) => t.objectStore(META).get(DONE_KEY));
  return !!flag;
}

/** يشغّل الترحيل لو ما اشتغلش قبل كده. بيرجّع تقرير بالأعداد المقروءة والمكتوبة. */
export async function migrateOnce(): Promise<MigrateReport> {
  if (await done()) return { ran: false, entities: [] };
  const entities: MigrateReport["entities"] = [];
  for (const { name, entity } of LEGACY_TABLES) {
    const rows = await readLegacy(name);
    let written = 0;
    for (const row of rows) {
      if (!row?.id) continue;
      const existing = await get(entity, String(row.id));
      // الصف الموجود بياخد الأولوية: الترحيل ما بيستبدلش اللي اتكتب في المخزن الجديد.
      if (existing) continue;
      if (await put(entity, row as { id?: string | null })) written += 1;
    }
    entities.push({ entity, read: rows.length, written });
  }
  const db = await openStore();
  if (db) {
    await tx(db, [META, LISTS], "readwrite", (t) => {
      t.objectStore(META).put({ key: DONE_KEY, at: Date.now() });
      // ملاحظة: الفهرس بيتبني في `put` صف صف — السطر ده للتوثيق إن الترحيل ما بيكتبش قايمة.
      void listKey("meta", "done");
    });
  }
  return { ran: true, entities };
}
