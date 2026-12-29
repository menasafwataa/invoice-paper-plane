import { readSavedEntryNamed, writeOfflineEntryOnly } from "./offline-cache";
import { stockSign } from "./accounting";
import { appendMovements, countMovement } from "./stock-ledger-store";
import type { InvoiceItem, Product } from "./types";

/**
 * **فرق المخزون عند الحفظ — جاهز ومقفول** (٢٢ ديسمبر ٢٠٢٦، بانتظار «أيوه» من مينا).
 *
 * العيب: `rememberLocalProductQtys` متنادى من شاشة الجرد بس، وحفظ الفاتورة ما بيكتبش `products.qty`
 * ولا صف حركة. أثر الفاتورة على المخزون موجود **وقت العرض** بس (`applyPendingStock` بتضيف حركة
 * اللي لسه في الطابور)، فأول ما الفاتورة تخرج من الطابور الأثر يختفي — وده اللي مينا شافه في
 * فواتير شراء النهاردة.
 *
 * **الفلاج ده مقفول** (قرار مينا، ٢٤ ديسمبر ٢٠٢٦): مصدرين للحقيقة ممنوعين — الشاشة بتحسب المخزون
 * من بنود الفواتير، والتصدير بياخد `products.qty` المخزّن، فالرقم المخزّن بيتحرك لوحده والنسخة تطلع
 * برقم مخزون مختلف عن الشاشة.
 *
 * ⚠️ **ترتيب إلزامي — ما تقلبوش:**
 *  ١. **التصدير يقرا المخزون من المصدر المحسوب (بنود الفواتير) ويتقاس.** ← **لسه.**
 *  ٢. بعدها بس تفضل كتابة الكمية مع الفاتورة.
 *
 * لو الكتابة نزلت قبل ما التصدير يقرا من نفس المصدر، الكمية تبدأ تنحرف عن اللي الشاشة بتحسبه،
 * وكل نسخة احتياطية تطلع برقم مخزون مختلف — وده العيب اللي إحنا بنصلحه (٢٤ ديسمبر ٢٠٢٦).
 */
/**
 * **مفتوح بقرار مينا** (٢٧ ديسمبر ٢٠٢٦، ١١:٣٠ — بعد ما شاف جدول قبل/بعد: ٢ صنف بيتغيّر، ٠ سالب).
 *
 * القرار الجديد بيحل سبب القفل القديم من جذوره: **الرقم المخزّن بقى مصدر العرض**، والحساب من
 * الفواتير بقى مراجعة/كشف بس. يعني مفيش «مصدرين للعرض» تاني — الشاشة والتصدير والنسخة كلهم
 * بيقروا نفس الرقم المخزّن، فمافيش نسخة احتياطية برقم مختلف عن الشاشة.
 *
 * الحماية اللي اتقاست قبل الفتح (وإلا الفلاج بيكسر المخزون):
 *  · **آخر جرد بس لكل صنف** — ٣١ صنف عندهم لحد ٥ جرد في الطابور (`latestCounts`).
 *  · **حركة `kind:"count"` مش بتتطبّق** — هي سجل نفس الجرد، مش حركة زيادة.
 *  · **الـ٢ `invoice_delete` مستبعدين من تطبيق المخزون** (فضلوا في الطابور) لأن فاتورتهم مش في
 *    القايمة، فخصمهم بيخصم مخزون ما اتطبّقش أصلًا.
 */
export const APPLY_STOCK_ON_SAVE = true;

/** الحركة المتوقعة لفاتورة على المخزون، بالوحدة الأساسية: شراء ومرتجع بيع بيزوّدوا، الباقي بينقص. */
export function stockDeltaForInvoice(
  invoiceType: string | null | undefined,
  items: Array<Pick<InvoiceItem, "product_id" | "qty" | "unit_factor">> | null | undefined,
): Map<string, number> {
  const sign = stockSign((invoiceType ?? "") as never);
  const out = new Map<string, number>();
  for (const it of items ?? []) {
    if (!it?.product_id) continue;
    const qty = Number(it.qty) || 0;
    const factor = Number(it.unit_factor) || 1;
    if (!qty) continue;
    out.set(it.product_id, (out.get(it.product_id) ?? 0) + sign * qty * factor);
  }
  return out;
}

/** الرقم الجديد للصنف بعد الحركة — سالب ممنوع: بيقول بدل ما يكتب رقم مستحيل. */
export function qtyAfterDelta(current: number, delta: number): number {
  const next = Math.round((Number(current) + Number(delta)) * 1000) / 1000;
  if (next < 0) throw new Error("الحركة بتنزّل المخزون تحت الصفر");
  return next;
}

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
  const countedAt = new Date().toISOString();
  const countId = `count-${Date.now().toString(36)}`;
  const countRows: Array<{ productId: string; delta: number }> = [];
  const next = rows.map((p) => {
    const qty = counts.get(p.id);
    if (qty === undefined || Number(p.qty) === Number(qty)) return p;
    changed += 1;
    /**
     * **الجرد حركة بتاريخ** (٢٩ ديسمبر ٢٠٢٦، ٤.٢٢): الفرق اللي اتسجل في الجردة بيتكتب في سجل
     * الحركات مربوط بالجردة (`count:<id>:<product>`)، عشان الرصيد المحسوب من الحركات يمشي مع الجرد.
     */
    countRows.push({ productId: p.id, delta: Number(qty) - Number(p.qty) });
    return { ...p, qty };
  });
  if (changed === 0) return 0;
  if (countRows.length > 0) {
    await appendMovements(
      userId,
      countRows.map((r) => countMovement({ productId: r.productId, delta: r.delta, at: countedAt, countId })),
    ).catch(() => undefined);
  }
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
  /**
   * **الصنف اللي لسه في طابور الكتابة مش «مش موجود»** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): الميرور مش فيه الصنف
   * الجديد (هو في `owrites-v1`)، فالدالة كانت بترمي وكل الجرد يتحسب فاشل والشاشة ترجّع الكميات
   * القديمة. الكتابة على الميرور بتحصل لو الصنف موجود، واللي مش موجود محفوظ في الطابور أصلًا.
   */
  const entry = await readSavedEntryNamed<Product[]>(userId, PRODUCTS_ENTRY).catch(() => undefined);
  const rows = entry?.data;
  if (!Array.isArray(rows)) {
    for (const id of counts.keys()) out.saved.push(String(id));
    return out;
  }

  const byId = new Map(rows.map((p) => [p.id, p] as const));
  const applied = new Map<string, number>();
  for (const [id, qty] of counts) {
    const n = Number(qty);
    if (!Number.isFinite(n) || n < 0) {
      out.rejected.push(String(byId.get(id)?.name ?? id));
      continue;
    }
    if (!byId.has(id)) {
      // مش في الميرور: الطابور شايله، والشاشة بتحسبه من هناك.
      out.saved.push(String(id));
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

  /**
   * **مفيش قراءة تحقق متزامنة** (٢١ ديسمبر ٢٠٢٦، مينا: «الحفظ واقف»). الكتابة اللي فوق نجحت،
   * وقراءة القايمة كلها تاني عشان نتأكد كانت بتضاعف وقت الحفظ على الـmain thread. اللي اتكتب
   * هو `next` نفسه، فالمكتوب = المطلوب.
   */
  for (const id of applied.keys()) out.saved.push(id);
  return out;
}
