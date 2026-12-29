import { readOfflineEntry, writeOfflineEntryVerified } from "./offline-cache";
import { stockSign } from "./accounting";
import { round3 } from "./stock-ledger";
import type { Invoice, InvoiceItem, StockLog } from "./types";

/**
 * **سجل حركات المخزون على الجهاز — الكتابة** (٢٩ ديسمبر ٢٠٢٦، ٤.٢٢).
 *
 * `stock-ledger.ts` فيه الحساب (حركة لكل مستند، عكس، رصيد = مجموع الحركات) من ٢٢ ديسمبر، **واللي
 * بيكتب الحركات عمره ما اتبنى** (`stock-ledger-store.ts (لسه)` في تعليق الملف). والنتيجة مقيسة على
 * نسخة مينا: `stock_movements` فيها **٧٠٤ صف — صفر منهم من فاتورة**، و٣٥١ صف فاضي بلا صنف وبلا كمية.
 * فكل حساب مخزون مبني على الحركات بيطلع صفر، وأي شاشة بتقرا الحركات بتحتاج المستندات بدالها.
 *
 * القواعد هنا هي اللي مينا قالها بالحرف (٢:٠٧ ص): «فاتوره البيع، فاتوره الشراء، مرتجع بيع، مرتجع
 * شراء — كل ده يؤثر على المخزون».
 *
 * ١. **الأربعة بيكتبوا حركة:** بيع − · شراء + · مرتجع بيع + · مرتجع شراء − (نفس `stockSign`، مش
 *    قاعدة تانية).
 * ٢. **الحركة مربوطة بالمستند:** `ref_type` + `ref_id` = معرّف المستند. من غيرهم مفيش تتبع ولا منع
 *    تكرار.
 * ٣. **مفتاح واحد لكل مستند + صنف:** `${ref_type}:${ref_id}:${product_id}` — نفس الفاتورة ما تكتبش
 *    حركتين مهما اتحفظت مرتين.
 * ٤. **التعديل والحذف بيعكسوا، ما بيمسحوش:** العكس حركة جديدة بمفتاح `…:r` ومشاور على الأصل
 *    (`reverses`). مفيش حركة بتتشال من السجل — ده اللي بيخلي الكشف يحكي اللي حصل.
 * ٥. **الافتتاحي والجرد والتسوية حركات بتاريخ:** `opening` · `count` · `adjustment`.
 * ٦. **الصفوف الموجودة ما بتتلمسش.** السجل بيتقرا زي ما هو وبيتضاف عليه؛ ٧٠٤ صف مينا و٣٥١ الفاضي
 *    بيفضلوا مكانهم (التنظيف قرار تاني، ومش على جهازه).
 *
 * **مفيش كتابة على أي جهاز من الملف ده لوحده**: الدوال بتتنادى وقت الحفظ/الحذف/الجرد، وكل كتابة
 * بتعدّي على `writeOfflineEntryVerified` (بترجع `false` لو التخزين رفض).
 */

/** أنواع المستند اللي بتكتب حركة. */
export type MovementRefType =
  | "invoice"
  | "purchase"
  | "sale_return"
  | "purchase_return"
  | "count"
  | "opening"
  | "adjustment";

export interface StoredMovement {
  id: string;
  product_id: string;
  warehouse_id: string | null;
  qty: number;
  kind: string;
  created_at: string;
  /** الوحدة اللي اتكتبت في المستند (كرتونة/علبة) — الحركة بتحمل وحدتها. */
  unit?: string | null;
  /** معامل الوحدة وقت الحركة. */
  factor?: number;
  /** الأثر بالوحدة الأساسية — هو الرقم اللي بيتجمع. */
  base_delta?: number;
  ref_type?: MovementRefType | null;
  ref_id?: string | null;
  /** للعكس: الحركة اللي دي بتلغيها. */
  reverses?: string | null;
}

export const MOVEMENTS_ENTRY = "stock_movements";

/** مفتاح الحركة: مستند + صنف. نفس المستند ما بيكتبش حركتين لنفس الصنف. */
export function movementKey(refType: MovementRefType, refId: string, productId: string): string {
  return `${refType}:${refId}:${productId}`;
}

/** نوع المستند من نوع الفاتورة — والإشارة من `stockSign` نفسها اللي بتحسب الرصيد. */
export function refTypeForInvoice(invoiceType: string | null | undefined): MovementRefType {
  switch (String(invoiceType ?? "")) {
    case "purchase":
      return "purchase";
    case "sale_return":
      return "sale_return";
    case "purchase_return":
      return "purchase_return";
    default:
      return "invoice";
  }
}

/**
 * حركات فاتورة واحدة، صنف واحد لكل حركة.
 *
 * الأثر = كمية البند × معامل وحدته × إشارة نوع المستند. البند اللي مالهوش كمية أو مالهوش صنف ما
 * بيكتبش حركة — مش صفر بيتسجل.
 */
export function movementsForInvoice(invoice: Invoice): StoredMovement[] {
  if (!invoice || !invoice.id) return [];
  const refType = refTypeForInvoice(invoice.invoice_type);
  const sign = stockSign((invoice.invoice_type ?? "") as never);
  const at = String(invoice.created_at ?? new Date().toISOString());
  const byProduct = new Map<string, { base: number; qty: number; unit: string | null; factors: Set<number> }>();
  for (const it of (invoice.invoice_items ?? []) as InvoiceItem[]) {
    const productId = it?.product_id;
    if (!productId) continue;
    const qty = Number(it.qty) || 0;
    if (!qty) continue;
    const factor = Number(it.unit_factor) || 1;
    const row = byProduct.get(productId) ?? { base: 0, qty: 0, unit: (it.unit as string | null) ?? null, factors: new Set<number>() };
    row.base += qty * factor;
    row.qty += qty;
    row.factors.add(factor);
    byProduct.set(productId, row);
  }
  const out: StoredMovement[] = [];
  for (const [productId, row] of byProduct) {
    const single = row.factors.size === 1 ? [...row.factors][0]! : null;
    out.push({
      id: movementKey(refType, String(invoice.id), productId),
      product_id: productId,
      warehouse_id: (invoice as { warehouse_id?: string | null }).warehouse_id ?? null,
      // وحدة واحدة في المستند: الحركة بوحدة المستند. أكتر من وحدة: بالوحدة الأساسية.
      qty: single === null ? round3(row.base) : round3(row.qty),
      kind: refType,
      created_at: at,
      unit: single === null ? null : row.unit,
      factor: single ?? 1,
      base_delta: round3(row.base * sign),
      ref_type: refType,
      ref_id: String(invoice.id),
      reverses: null,
    });
  }
  return out;
}

/** عكس حركة: نفس الأثر بالإشارة المعاكسة، مفتاح جديد، ومشاور على الأصل. */
export function reversalFor(row: StoredMovement, at: string): StoredMovement {
  return {
    ...row,
    id: `${row.id}:r`,
    qty: round3(-(Number(row.qty) || 0)),
    base_delta: round3(-(Number(row.base_delta ?? row.qty) || 0)),
    created_at: at,
    reverses: row.id,
  };
}

export interface AppendReport {
  added: number;
  /** حركات موجودة بنفس المفتاح — ما اتكتبتش تاني. */
  skipped: number;
  /** التخزين رفض: اللي اتحسب ما اتحفظش. */
  saved: boolean;
}

/**
 * **الإضافة بلا مسح**: السجل اللي على الجهاز بيتقرا زي ما هو، والحركات الجديدة بتتضاف عليه، والمفتاح
 * الموجود بيتخطّى. أي صف قديم (بلا `base_delta` أو بلا صنف) بيفضل مكانه بالحرف.
 */
export async function appendMovements(uid: string, rows: StoredMovement[]): Promise<AppendReport> {
  if (!uid) return { added: 0, skipped: 0, saved: false };
  if (rows.length === 0) return { added: 0, skipped: 0, saved: true };
  const current = await readMovements(uid);
  const have = new Set(current.map((r) => String(r?.id ?? "")));
  const fresh = rows.filter((r) => r && r.id && !have.has(r.id));
  if (fresh.length === 0) return { added: 0, skipped: rows.length, saved: true };
  const next = [...current, ...fresh];
  const saved = await writeOfflineEntryVerified(uid, MOVEMENTS_ENTRY, {
    data: next,
    savedAt: Date.now(),
  }).catch(() => false);
  return { added: fresh.length, skipped: rows.length - fresh.length, saved: Boolean(saved) };
}

/** كل الحركات اللي على الجهاز — الصفوف القديمة زي ما هي. */
export async function readMovements(uid: string): Promise<StoredMovement[]> {
  if (!uid) return [];
  const rows = await readOfflineEntry<StoredMovement[]>(MOVEMENTS_ENTRY, uid).catch(() => undefined);
  return Array.isArray(rows) ? (rows as StoredMovement[]) : [];
}

/** حركة واحدة معرّفها معروف (للاختبارات والكشف). */
export function movementById(rows: StoredMovement[], id: string): StoredMovement | undefined {
  return rows.find((r) => String(r?.id ?? "") === id);
}

/**
 * **الرصيد من الحركات**: مجموع `base_delta` لكل صنف.
 *
 * الصف القديم اللي مالهوش `base_delta` (زي الـ٧٠٤ اللي على جهاز مينا) بيتحسب بـ`qty` بتاعه — نفس
 * الرقم اللي أي جمع قديم كان بيعمله، عشان الأرقام ما تتغيّرش بسبب إضافة العمود.
 */
export function balanceFromMovements(rows: StoredMovement[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) {
    const productId = String(r?.product_id ?? "");
    if (!productId) continue;
    const delta = Number.isFinite(Number(r.base_delta)) ? Number(r.base_delta) : Number(r.qty) || 0;
    out.set(productId, round3((out.get(productId) ?? 0) + delta));
  }
  return out;
}

/**
 * **حركة التسوية والافتتاحي** (قرار الوالد ٢:٠٨ ص): الافتتاحي = المخزّن الحالي بتاريخ الترحيل،
 * والفرق بين مجموع الحركات والمخزّن بيتسجل حركة **تسوية** ظاهرة بسببها — مش مدفون ومش بيغيّر أي
 * رقم معروض.
 *
 * `openingFor` = المخزّن − مجموع الحركات الموجود. لو طلع سالب، الحركة بتتكتب بقيمتها السالبة (زي
 * ما هي) — عرضها لمينا قبل التنفيذ شرط، مش الكود هو اللي يقرر.
 */
export function openingMovement(input: {
  productId: string;
  opening: number;
  at: string;
  warehouseId?: string | null;
}): StoredMovement {
  return {
    id: `opening:migration-1:${input.productId}`,
    product_id: input.productId,
    warehouse_id: input.warehouseId ?? null,
    qty: round3(input.opening),
    kind: "opening",
    created_at: input.at,
    unit: null,
    factor: 1,
    base_delta: round3(input.opening),
    ref_type: "opening",
    ref_id: "migration-1",
    reverses: null,
  };
}

/** حركة تسوية للفرق قبل الترحيل — ظاهرة في الكشف بسببها. */
export function adjustmentMovement(input: {
  productId: string;
  delta: number;
  at: string;
  reason?: string;
  warehouseId?: string | null;
}): StoredMovement {
  return {
    id: `adjustment:pre-ledger-1:${input.productId}`,
    product_id: input.productId,
    warehouse_id: input.warehouseId ?? null,
    qty: round3(input.delta),
    kind: "adjustment",
    created_at: input.at,
    unit: null,
    factor: 1,
    base_delta: round3(input.delta),
    ref_type: "adjustment",
    ref_id: "pre-ledger-1",
    reverses: null,
  };
}

/** حركة جرد: الفرق اللي اتسجل عند الاعتماد. */
export function countMovement(input: {
  productId: string;
  delta: number;
  at: string;
  countId: string;
  warehouseId?: string | null;
}): StoredMovement {
  return {
    id: movementKey("count", input.countId, input.productId),
    product_id: input.productId,
    warehouse_id: input.warehouseId ?? null,
    qty: round3(input.delta),
    kind: "count",
    created_at: input.at,
    unit: null,
    factor: 1,
    base_delta: round3(input.delta),
    ref_type: "count",
    ref_id: input.countId,
    reverses: null,
  };
}

/**
 * **حركات الترحيل في كشف حركة الصنف** (٢٩ ديسمبر ٢٠٢٦، شرط الوالد: «التسوية تظهر في الكشف بسبب
 * واضح، مش سطر مخفي»).
 *
 * الحركات دي (الافتتاحي والتسوية) بتتكتب على الجهاز ومش بتروح للسيرفر، فالكشف اللي بيقرا جدول
 * السيرفر ما بيشوفهاش. الدالة دي بتحوّلها لشكل السجل اللي الشاشة بترسمه — `opening` بيفضل افتتاحي
 * (الشاشة بتقراه كرصيد أول المدة)، والتسوية بنوعها الجديد وبسببها.
 *
 * **حركات الفواتير مش هنا**: الكشف بيعرضها من المستندات (`moves`)، وعرضها تاني من السجل = سطرين
 * لنفس الفاتورة.
 */
export function ledgerLogRows(rows: StoredMovement[], productId: string): StockLog[] {
  const wanted = String(productId ?? "");
  if (!wanted) return [];
  const out: StockLog[] = [];
  for (const r of rows) {
    if (String(r?.product_id ?? "") !== wanted) continue;
    const refType = r.ref_type ?? (r.kind === "count" ? "count" : null);
    if (refType !== "opening" && refType !== "adjustment") continue;
    const delta = Number.isFinite(Number(r.base_delta)) ? Number(r.base_delta) : Number(r.qty) || 0;
    out.push({
      id: String(r.id),
      product_id: wanted,
      warehouse_id: r.warehouse_id ?? null,
      qty_before: 0,
      qty_after: 0,
      delta,
      kind: refType === "opening" ? "opening" : "adjustment",
      note: refType === "adjustment" ? "فرق قبل الترحيل — بضاعة خرجت من غير فاتورة" : "رصيد أول المدة",
      reference: refType === "adjustment" ? "pre-ledger-1" : "migration-1",
      created_at: String(r.created_at ?? ""),
    });
  }
  return out;
}

/**
 * **حذف مستند = عكس حركاته** (٢٩ ديسمبر ٢٠٢٦): الحركة الأصلية بتفضل في السجل، والعكس بيتضاف مرة
 * واحدة بمفتاح `:r`. النداء المتكرر (إعادة محاولة، أو حذف اتكرر) ما بيضاعفش.
 */
export async function reverseLedgerForInvoice(uid: string, invoiceId: string, at = new Date().toISOString()): Promise<number> {
  const id = String(invoiceId ?? "");
  if (!uid || !id) return 0;
  const rows = await readMovements(uid);
  const alreadyReversed = new Set(rows.map((r) => String(r.reverses ?? "")).filter(Boolean));
  const targets = rows.filter((r) => String(r.ref_id ?? "") === id && !String(r.id).endsWith(":r") && !alreadyReversed.has(String(r.id)));
  if (targets.length === 0) return 0;
  await appendMovements(uid, targets.map((r) => reversalFor(r, at)));
  return targets.length;
}
