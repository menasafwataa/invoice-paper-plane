/**
 * **المرحلة ٢: الحفظ بيكتب صف واحد في المخزن الجديد** (٢٨ ديسمبر ٢٠٢٦).
 *
 * المسار ده **مرآة**، مش مصدر قراءة: كل صف بيتحفظ في المسار القديم زي ما هو، وبيتنسخ كمان صف واحد
 * في المخزن الجديد. الشاشات لسه بتقرا من القديم، فمفيش سلوك بيتغيّر — والقياس بيقارن العددين.
 *
 * المرحلة ٣ هي اللي بتحوّل القراءة، وساعتها المرآة دي بتبقى المصدر.
 */
import { put, remove } from "./records";

/** الأسماء القديمة اللي ليها كيان في المخزن. */
const ENTITY_OF: Record<string, string> = {
  invoices: "invoices",
  invoices_recent: "invoices",
  invoices_full: "invoices",
  invoice_items: "invoice_items",
  payments: "payments",
  stock_movements: "stock_movements",
  products: "products",
  customers: "customers",
  suppliers: "suppliers",
};

/** الكيان من اسم الصف القديم، أو `null` لو الاسم مش من الجداول دي. */
export function entityOfEntry(name: string): string | null {
  const base = String(name).split(":")[0] ?? "";
  return ENTITY_OF[base] ?? null;
}

/**
 * ينسخ صف واحد للمخزن الجديد. القايمة بتتفرّق لصفوف — **كل صف بيتكتب بمعرّفه**، فمفيش «قايمة أقصر»
 * في المخزن الجديد: صف مش مذكور ما بيتلمسش.
 */
export async function mirrorEntry(name: string, data: unknown): Promise<{ entity: string | null; written: number }> {
  const entity = entityOfEntry(name);
  if (!entity) return { entity: null, written: 0 };
  const rows = Array.isArray(data) ? data : data && typeof data === "object" ? [data] : [];
  let written = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (await put(entity, row as { id?: string | null })) written += 1;
  }
  return { entity, written };
}

/** يمسح صف واحد بالمعرّف من المخزن الجديد (زي الحذف في القديم). */
export async function mirrorRemove(name: string, id: string): Promise<boolean> {
  const entity = entityOfEntry(name);
  if (!entity || !id) return false;
  return remove(entity, id);
}
