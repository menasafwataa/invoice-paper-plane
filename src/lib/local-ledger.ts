/**
 * The device's own record of what it has done that the server has not seen yet.
 *
 * An invoice saved with no signal, a transfer between two warehouses, and a delete all move the same
 * things: how much of an item is on a shelf, and what a customer or a supplier owes. When every
 * screen worked that out for itself, the same sale could be counted on one screen and not on
 * another — the defect he hates most. Everything that needs those numbers asks this file, so the
 * answer is the same everywhere and in the same direction.
 *
 * Nothing here talks to the server, and nothing here is a second set of rules: the sign of a
 * movement comes from the same `stockSign` the invoice screens use. The queue is the input; the
 * server is told afterwards.
 */
import { stockSign } from "./accounting";
import type { InvoiceItem, InvoiceType } from "./types";
import type { QueuedWrite } from "./write-queue";

/** What made a movement, so a screen can say why a quantity changed. */
export type StockSource = "invoice" | "transfer" | "invoice_delete" | "count";

export interface StockMovement {
  productId: string;
  /** The warehouse it happened in, or null when the device does not know which one. */
  warehouseId: string | null;
  /** In base units: positive brings stock in, negative takes it out. */
  qty: number;
  source: StockSource;
  /** وقت العملية نفسها (ISO) — بيتكتب في النسخة الاحتياطية بدل وقت التصدير. */
  createdAt?: string;
  /** معرّف الكتابة في الطابور اللي الحركة جاية منها. */
  clientId?: string;
}

const key = (warehouse: string, product: string) => `${warehouse}:${product}`;

/** The stock an invoice moved, signed the way the server signs it. */
export function invoiceStockMovements(
  invoice: { invoice_type: InvoiceType; warehouse_id?: string | null } | null | undefined,
  items: InvoiceItem[] | null | undefined,
): StockMovement[] {
  /**
   * **دالة حركة ما تسقّطش الشاشة** (٢٨ ديسمبر ٢٠٢٦، بوابة: `Cannot read properties of undefined
   * (reading 'invoice_type')` في شاشة التعديل وقايمة الفواتير). الدالة بتتنداه من أكتر من مسار،
   * وصف ناقص من الطابور مش سبب كافٍ إن شاشة تبيض.
   */
  if (!invoice || !invoice.invoice_type) return [];
  const sign = stockSign(invoice.invoice_type);
  const warehouseId = invoice.warehouse_id ?? null;
  return (Array.isArray(items) ? items : [])
    .filter((it) => !!it?.product_id)
    .map((it) => ({
      productId: it.product_id as string,
      warehouseId,
      qty: sign * Number(it.qty) * (Number(it.unit_factor) || 1),
      source: "invoice" as const,
    }));
}

/** The same invoice's stock, taken back out again: a delete is the movement with the sign flipped. */
export function reverseStockMovements(movements: StockMovement[]): StockMovement[] {
  return movements.map((m) => ({ ...m, qty: -m.qty, source: "invoice_delete" as const }));
}

/** Both halves of a transfer: out of the source warehouse, into the target. */
export function transferStockMovements(from: string, to: string, productId: string, qty: number): StockMovement[] {
  return [
    { productId, warehouseId: from, qty: -Math.abs(qty), source: "transfer" },
    { productId, warehouseId: to, qty: Math.abs(qty), source: "transfer" },
  ];
}

/** The transfers in the write queue, oldest first, as the movements they already are. */
export function queuedTransferMovements(writes: QueuedWrite[]): StockMovement[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "transfer" }> => w.op === "transfer")
    .sort((a, b) => a.createdAt - b.createdAt)
    .flatMap((w) =>
      transferStockMovements(w.args.from, w.args.to, w.args.productId, w.args.qty).map((m) => ({
        ...m,
        // وقت العملية نفسها — النسخة الاحتياطية كانت بتكتب وقت التصدير.
        createdAt: new Date(w.createdAt).toISOString(),
        clientId: w.clientId,
      })),
    );
}

/**
 * The counts still on the device, as the movement they already made.
 *
 * An approved stocktake is written to the item's quantity and to the warehouse it was counted in
 * (or to the «بلا مخزن» bucket when the count is company-wide). While it waits in the queue the
 * products list already shows the counted number, but the per-warehouse rows — the shelves on the
 * warehouses screen and the branch figure on the stock screen — kept the number from before: two
 * screens, two quantities for the same item, exactly the defect he hates most.
 */
export function queuedCountMovements(writes: QueuedWrite[]): StockMovement[] {
  /**
   * **آخر جرد بس لكل صنف** (٢٧ ديسمبر ٢٠٢٦، قياس على دامب مينا): ٣١ صنف عندهم أكتر من جرد في
   * الطابور (لحد ٥). كل جرد فيه `base` = الرقم اللي قبله، فالفرق بتاعه محسوب على الجرد اللي قبله؛
   * جمع الفروق كلها بيسيب أثر الجردات القديمة مرتين. آخر جرد بيلغي اللي قبله لأنه **قيمة مطلقة**.
   */
  return latestCounts(writes)
    .flatMap((w) => {
      const after = Number(w.args.qty) || 0;
      const before = Number(w.args.base ?? w.args.qty) || 0;
      const change = Math.round((after - before) * 1000) / 1000;
      if (change === 0) return [];
      return [
        {
          productId: w.args.id,
          warehouseId: w.args.warehouseId ?? null,
          qty: change,
          source: "count" as const,
          createdAt: new Date(w.createdAt).toISOString(),
          clientId: w.clientId,
        },
      ];
    });
}

/**
 * The counted quantity of every item whose count is still on the device: the number the count says,
 * not a difference. The stock screen already put that number on the item when it was approved, so
 * applying the difference again would take the count off twice.
 */
export function pendingCountQuantities(writes: QueuedWrite[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const w of latestCounts(writes)) out.set(w.args.id, Number(w.args.qty) || 0);
  return out;
}

/**
 * **آخر جرد لكل صنف، بالوقت مش بترتيب القايمة** (٢٧ ديسمبر ٢٠٢٦): الطابور ممكن يوصل بترتيب مختلف
 * عن ترتيب الكتابة (دفعات، إعادة تحميل)، و«آخر واحد في القايمة» مش بالضرورة آخر جرد. الترتيب
 * بـ`createdAt` بيخلي النتيجة واحدة مهما كان الترتيب.
 */
function latestCounts(writes: QueuedWrite[]): Array<Extract<QueuedWrite, { op: "stock_count" }>> {
  const best = new Map<string, Extract<QueuedWrite, { op: "stock_count" }>>();
  for (const w of writes) {
    if (w.op !== "stock_count") continue;
    const prev = best.get(w.args.id);
    if (!prev || String(w.createdAt) >= String(prev.createdAt)) best.set(w.args.id, w);
  }
  return [...best.values()];
}

/** The stock reversals of the invoices deleted on the device and not yet removed on the server. */
export function queuedDeleteMovements(
  writes: QueuedWrite[],
  /**
   * **بس الحذف اللي أصله لسه في الحساب** (٢٤ ديسمبر ٢٠٢٦): الفاتورة المحذوفة بتتشال من القايمة اللي
   * الشاشة بتحسب عليها، فحركتها الأصلية اختفت. الحركة العكسية بتتضاف لما الفاتورة **لسه** في الحساب
   * (وضع المزامنة: السيرفر شايلها). من غير الفلتر دي، الرجوع بيتحسب مرتين: ٢٠ → بيع ٢ → حذف = ٢٢.
   */
  keepInvoiceIds?: Set<string>,
): StockMovement[] {
  return writes
    .filter((w): w is Extract<QueuedWrite, { op: "invoice_delete" }> => w.op === "invoice_delete")
    .filter((w) => (keepInvoiceIds ? keepInvoiceIds.has(w.args.id) : true))
    .flatMap((w) => w.args.stock ?? []);
}

/** Every movement added up per item, across all warehouses. */
export function productDeltas(movements: StockMovement[]): Map<string, number> {
  const delta = new Map<string, number>();
  for (const m of movements) delta.set(m.productId, (delta.get(m.productId) ?? 0) + m.qty);
  return delta;
}

/** Every movement added up per warehouse and item, keyed `warehouse:product`. */
export function warehouseDeltas(movements: StockMovement[]): Map<string, number> {
  const delta = new Map<string, number>();
  for (const m of movements) {
    if (!m.warehouseId) continue;
    const k = key(m.warehouseId, m.productId);
    delta.set(k, (delta.get(k) ?? 0) + m.qty);
  }
  return delta;
}

/** The key the warehouse map uses, for a screen that needs to look one figure up. */
export const warehouseStockKey = key;
