import { stockSign } from "./accounting";
import type { Invoice, InvoiceItem, Product } from "./types";

/**
 * **رصيد المخزون من المستندات** (٢٣ ديسمبر ٢٠٢٦).
 *
 * على الجهاز، `products.qty` بيفضل الرقم اللي اتكتب في فورم الصنف (الرصيد الافتتاحي) لأن كتابة
 * الرصيد عند الحفظ مقفولة (`APPLY_STOCK_ON_SAVE` في `local-products.ts`) بانتظار موافقة مينا.
 * الفواتير بتتحفظ لكن الرقم المخزّن ما بيتحركش، فالصنف اللي جاله رصيد افتتاحي ١٠ بيفضل ١٠ بعد بيع ٢،
 * والصنف اللي ملهوش افتتاحي بيفضل صفر مهما اشتريت — و«خلص من المخزون» بتظهر على صنف مليان.
 *
 * الحل هنا: الرقم المعروض = الرصيد المخزّن + صافي حركة كل مستند محفوظ على الجهاز. مفيش أي كتابة:
 * `products.qty` ما بيتغيّرش، والحقيقة واحدة لأن كل الشاشات بتقرا من الدالة دي.
 *
 * المستندات اللي لسه في الطابور **ما بتتحسبش هنا**: `applyPendingStock` في `pending.ts` بتحسبها
 * بالفعل، وحسابها مرتين معناه رصيد غلط.
 */

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** صافي أثر مستند واحد على صنف، بالوحدة الأساسية (كمية × معامل × اتجاه). */
export function invoiceDeltas(
  invoice: Pick<Invoice, "invoice_type" | "invoice_items"> | null | undefined,
): Map<string, number> {
  const out = new Map<string, number>();
  if (!invoice) return out;
  const sign = stockSign(invoice.invoice_type as never);
  for (const it of (invoice.invoice_items ?? []) as InvoiceItem[]) {
    const id = it?.product_id;
    if (!id) continue;
    const qty = Number(it.qty) || 0;
    if (!qty) continue;
    const factor = Number(it.unit_factor) || 1;
    out.set(id, round3((out.get(id) ?? 0) + sign * qty * factor));
  }
  return out;
}

/**
 * **نتيجة الحركة بتتحفظ على القايمة نفسها** (٢٣ ديسمبر ٢٠٢٦، الأداء): على حساب فيه ١٠٧٣٤ فاتورة،
 * جمع حركة كل المستندات بيتعمل على الـmain thread في كل رندر — فشاشة «تعديل» و«فاتورة بعد الحفظ»
 * بتتأخر. القايمة اللي بترجع من `useQuery` هي نفس المرجع لحد ما تتحدّث، فالتخزين عليها آمن:
 * نفس القايمة = نفس النتيجة، ومن غير أي حساب تاني.
 */
const deltaCache = new WeakMap<object, Map<string, number>>();

/** صافي حركة كل الأصناف من المستندات المحفوظة على الجهاز، مع استثناء اللي في الطابور. */
export function savedStockDeltas(
  invoices: Invoice[],
  skipIds: Set<string> = new Set(),
): Map<string, number> {
  if (skipIds.size === 0) {
    const hit = deltaCache.get(invoices);
    if (hit) return hit;
  }
  const total = new Map<string, number>();
  for (const inv of invoices) {
    if (!inv || skipIds.has(inv.id)) continue;
    for (const [productId, delta] of invoiceDeltas(inv)) {
      total.set(productId, round3((total.get(productId) ?? 0) + delta));
    }
  }
  if (skipIds.size === 0) deltaCache.set(invoices, total);
  return total;
}

/** الأصناف برصيدها المعروض: المخزّن + حركة المستندات. الصنف اللي مالهاش حركة يفضل زي ما هو. */
export function applySavedStock(
  products: Product[],
  invoices: Invoice[],
  skipIds: Set<string> = new Set(),
): Product[] {
  const deltas = savedStockDeltas(invoices, skipIds);
  if (deltas.size === 0) return products;
  return products.map((p) => {
    const delta = deltas.get(p.id);
    if (delta === undefined) return p;
    return { ...p, qty: round3((Number(p.qty) || 0) + delta) };
  });
}

/**
 * **مصدر واحد للرصيد**: كل صنف ← رقمه المخزّن (الافتتاحي) + حركة **كل** المستندات.
 *
 * المستندات بتيجي من الطابور ومن المحفوظ، وبتتكرر بمعرّفها: المستند الواحد بيتحسب مرة واحدة
 * (مني، ٢٣ ديسمبر ٢٠٢٦: «امنع التكرار بالـid، مش باستثناء صفوف كاملة»).
 */
export function documentStockMap(
  products: Array<Pick<Product, "id" | "qty">>,
  documents: Invoice[],
): Map<string, number> {
  const seen = new Set<string>();
  const deltas = new Map<string, number>();
  for (const doc of documents) {
    if (!doc || !doc.id || seen.has(doc.id)) continue;
    seen.add(doc.id);
    for (const [productId, delta] of invoiceDeltas(doc)) {
      deltas.set(productId, round3((deltas.get(productId) ?? 0) + delta));
    }
  }
  const out = new Map<string, number>();
  for (const p of products) out.set(p.id, round3((Number(p.qty) || 0) + (deltas.get(p.id) ?? 0)));
  return out;
}

/**
 * **كل صفوف الطابور للجهاز، مهما كان مفتاح الشركة** (٢٣ ديسمبر ٢٠٢٦).
 *
 * `readQueue(userId)` بتقرا مفتاح واحد مبني على «نطاق الكاش» الحالي، والنطاق بيتحدد بعد الرسم الأول،
 * فالشاشة كانت بتقرا مفتاح `…:none` وتلاقيه فاضي وترجع لرقم المخزون المخزّن. هنا بنقرا كل مفاتيح
 * `oqueue-v2:<userId>:*` ونجمعهم بمعرّف الصف — القايمة اللي على الجهاز هي اللي بتتحسب.
 */
export function readDeviceQueue(userId: string): QueuedInvoiceLike[] {
  if (typeof localStorage === "undefined" || !userId) return [];
  const prefix = `oqueue-v2:${userId}:`;
  const out: QueuedInvoiceLike[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (!key || !key.startsWith(prefix)) continue;
    let rows: unknown;
    try {
      rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    } catch {
      continue;
    }
    if (!Array.isArray(rows)) continue;
    for (const row of rows as QueuedInvoiceLike[]) {
      if (!row?.localId || seen.has(row.localId)) continue;
      seen.add(row.localId);
      out.push(row);
    }
  }
  return out;
}

/** أقل شكل محتاجه الحساب من صف الطابور. */
export interface QueuedInvoiceLike {
  localId: string;
  invoiceSent?: boolean;
  kind?: string;
  invoice?: Invoice;
  items?: InvoiceItem[];
}

/**
 * **العدّ المعتمد بيكسب على كل حركة قبله** (٢٣ ديسمبر ٢٠٢٦، ٣١٨/٣٠٩).
 *
 * الجرد كان بيكتب `products.qty` والشاشات بتقرا من المستندات، فالجرد «ما بيعملش حاجة»، والرصيد
 * يفضل رقمين لنفس الصنف. القاعدة هنا واحدة:
 *
 *   الرصيد = آخر عدّ معتمد + حركة المستندات اللي **بعد** العدّ
 *
 * ولو مفيش عدّ: الرصيد = المخزّن + حركة كل المستندات (زي الأول).
 */
export function applySavedStockAfterCounts(
  products: Product[],
  invoices: Invoice[],
  countTimes: Map<string, number>,
  skipIds: Set<string> = new Set(),
): Product[] {
  const total = savedStockDeltas(invoices, skipIds);
  if (total.size === 0 && countTimes.size === 0) return products;
  // حركة المستندات اللي بعد كل عدّ، لكل صنف معدود — نفس دالة الحركة (`invoiceDeltas`).
  const afterCount = new Map<string, number>();
  if (countTimes.size > 0) {
    for (const inv of invoices) {
      if (!inv || skipIds.has(inv.id)) continue;
      const at = Date.parse(String(inv.created_at ?? ""));
      if (!Number.isFinite(at)) continue;
      for (const [productId, delta] of invoiceDeltas(inv)) {
        const countAt = countTimes.get(productId);
        if (countAt === undefined || at <= countAt) continue;
        afterCount.set(productId, round3((afterCount.get(productId) ?? 0) + delta));
      }
    }
  }
  return products.map((p) => {
    const countAt = countTimes.get(p.id);
    if (countAt === undefined) {
      const delta = total.get(p.id);
      return delta === undefined ? p : { ...p, qty: round3((Number(p.qty) || 0) + delta) };
    }
    const stored = Number(p.qty) || 0;
    const since = afterCount.get(p.id) ?? 0;
    return { ...p, qty: round3(stored + since) };
  });
}
