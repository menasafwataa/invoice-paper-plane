import { readSavedEntryNamed, writeOfflineEntryOnly } from "./offline-cache";
import type { Product } from "./types";

export const PRODUCTS_ENTRY = "products";

export async function rememberLocalProductQtys(userId: string, counts: Map<string, number>): Promise<number> {
  if (!userId) throw new Error("no signed-in user: the counted quantity is not on the device");
  if (counts.size === 0) return 0;
  const entry = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY);
  const rows = entry?.data;
  if (!Array.isArray(rows)) throw new Error("the products list is not on the device: the counted quantity is not saved");
  for (const [id, qty] of counts) {
    if (!Number.isFinite(Number(qty)) || Number(qty) < 0) {
      throw new Error(`العدد المتعدّد للصنف ${id} سالب — الجرد ما بيكتبش رقم سالب`);
    }
  }
  const known = new Set(rows.map((p) => p.id));
  for (const id of counts.keys()) if (!known.has(id)) throw new Error("the counted product is not in the device list");
  let changed = 0;
  const next = rows.map((p) => {
    const qty = counts.get(p.id);
    if (qty === undefined || Number(p.qty) === Number(qty)) return p;
    changed += 1;
    return { ...p, qty };
  });
  if (changed === 0) return 0;
  await writeOfflineEntryOnly(userId, PRODUCTS_ENTRY, {
    data: next,
    savedAt: Date.now(),
    queryKey: ["products"],
  } as never);
  const check = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY);
  const saved = Array.isArray(check?.data) ? check!.data : [];
  for (const [id, qty] of counts) {
    const row = saved.find((p) => p.id === id);
    if (!row || Number(row.qty) !== Number(qty)) throw new Error("the counted quantity did not read back from the device");
  }
  return changed;
}

export async function rememberLocalProductQty(userId: string, productId: string, qty: number): Promise<void> {
  await rememberLocalProductQtys(userId, new Map([[productId, qty]]));
}

/**
 * **كتابة الجرد على الجهاز من غير ما صنف واحد يوقف الباقي** (٢١ ديسمبر ٢٠٢٦، مينا): لو صنف مش في
 * قائمة الجهاز، النسخة القديمة كانت بترمي استثناء فكل الجرد يتحسب فاشل («تعذر تحديث ٧ صنف») من غير
 * ما تقول أي صنف ولا ليه. النسخة دي بترجّع اللي اتكتب واللي ما اتكتبش بالاسم.
 */
export async function rememberLocalProductQtysLoose(
  userId: string,
  counts: Map<string, number>,
): Promise<{ saved: string[]; missing: string[]; rejected: string[] }> {
  const out = { saved: [] as string[], missing: [] as string[], rejected: [] as string[] };
  if (!userId) throw new Error("no signed-in user: the counted quantity is not on the device");
  if (counts.size === 0) return out;
  const entry = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY);
  const rows = entry?.data;
  if (!Array.isArray(rows)) throw new Error("the products list is not on the device: the counted quantity is not saved");

  const byId = new Map(rows.map((p) => [p.id, p] as const));
  const applied = new Map<string, number>();
  for (const [id, qty] of counts) {
    const n = Number(qty);
    if (!Number.isFinite(n) || n < 0) {
      out.rejected.push(String(byId.get(id)?.name ?? id));
      continue;
    }
    if (!byId.has(id)) {
      out.missing.push(String(id));
      continue;
    }
    applied.set(id, n);
  }
  if (applied.size === 0) return out;

  const next = rows.map((p) => {
    const qty = applied.get(p.id);
    return qty === undefined ? p : { ...p, qty };
  });
  await writeOfflineEntryOnly(userId, PRODUCTS_ENTRY, { data: next, savedAt: Date.now(), queryKey: ["products"] } as never);

  const check = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY);
  const saved = Array.isArray(check?.data) ? check!.data : [];
  const savedById = new Map(saved.map((p) => [p.id, p] as const));
  for (const [id, qty] of applied) {
    const row = savedById.get(id);
    if (row && Number(row.qty) === Number(qty)) out.saved.push(id);
    else out.rejected.push(String(byId.get(id)?.name ?? id));
  }
  return out;
}
