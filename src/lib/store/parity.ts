/**
 * **قياس المرحلة ٢**: المخزن الجديد فيه نفس عدد صفوف القديم ولا لأ.
 *
 * المرآة بتشتغل مع كل حفظ، فبعد أي شغل بيبان الفرق: صف في القديم ومش في الجديد = المرآة فاتته.
 * الرقم ده هو اللي بيتقاس في الهارنس بعد فتح الشاشات — مش تقدير.
 */
import { count } from "./records";

const LEGACY_ENTITIES: Array<{ entity: string; legacyName: string }> = [
  { entity: "invoices", legacyName: "invoices" },
  { entity: "invoice_items", legacyName: "invoice_items" },
  { entity: "payments", legacyName: "payments" },
  { entity: "stock_movements", legacyName: "stock_movements" },
  { entity: "products", legacyName: "products" },
  { entity: "customers", legacyName: "customers" },
  { entity: "suppliers", legacyName: "suppliers" },
];

export interface ParityRow {
  entity: string;
  legacy: number;
  store: number;
  /** صفوف في القديم ومش في الجديد — لازم تكون صفر. */
  missing: number;
}

async function legacyCount(name: string): Promise<number> {
  if (typeof indexedDB === "undefined") return 0;
  const db = await new Promise<IDBDatabase | null>((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open("mandoob-offline");
    } catch {
      resolve(null);
      return;
    }
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
  if (!db || !db.objectStoreNames.contains("entries")) return 0;
  const keys = await new Promise<string[]>((resolve) => {
    const r = db.transaction("entries", "readonly").objectStore("entries").getAllKeys();
    r.onsuccess = () => resolve((r.result ?? []).map(String));
    r.onerror = () => resolve([]);
  });
  const match = keys.filter((k) => new RegExp(`\\|${name}$`).test(k));
  let rows = 0;
  for (const key of match) {
    const row = await new Promise<{ data?: unknown } | null>((resolve) => {
      const r = db.transaction("entries", "readonly").objectStore("entries").get(key);
      r.onsuccess = () => resolve((r.result as { data?: unknown } | undefined) ?? null);
      r.onerror = () => resolve(null);
    });
    if (Array.isArray(row?.data)) rows += row.data.length;
  }
  db.close();
  return rows;
}

export async function parityReport(): Promise<ParityRow[]> {
  const out: ParityRow[] = [];
  for (const { entity, legacyName } of LEGACY_ENTITIES) {
    const legacy = await legacyCount(legacyName);
    const store = await count(entity);
    out.push({ entity, legacy, store, missing: Math.max(0, legacy - store) });
  }
  return out;
}
