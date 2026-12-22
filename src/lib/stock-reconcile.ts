import { invoiceStockMovements } from "./local-ledger";
import type { Invoice, InvoiceItem, Product, StockLog } from "./types";

/**
 * **إصلاح المخزون: كل فاتورة مؤثرة على المخزون ليها حركة مسجّلة على الجهاز** (٢٢ ديسمبر ٢٠٢٦).
 *
 * مينا: «فاتورة الشراء أصنافها مش مسمّعة في المخزون». السيرفر بيعدّل `products.qty` وقت الحفظ، لكن
 * مفيش سجل على الجهاز يربط الفاتورة بحركتها — فلو حصل أي خلل (فاتورة قديمة، استرجاع، كتابة ضاعت)
 * مفيش حاجة تقول لنا إيه الناقص، ومفيش حاجة تصلّحه.
 *
 * القرار (مينا، ٢٢ ديسمبر): **جهاز-بس**. الحركة بتتكتب في مرآة الجهاز بـ`kind:'invoice'` و
 * `invoice_id`، وعمرها ما بتترفع للسيرفر (الجدول هناك ما يقبلهاش)، والاسترجاع بيتخطاها، والإصلاح
 * بيعيد بناءها من الفواتير نفسها.
 *
 * الـidempotency على الكود (مفيش unique index على السيرفر): المفتاح `invoice_id:product_id:kind`،
 * والحركة اللي موجودة ما بتتكتبش تاني.
 */

/**
 * الأنواع اللي بتحرّك المخزون.
 *
 * **`"sale"` كان نوع مش موجود** (٢٢ ديسمبر ٢٠٢٦): البرنامج بيسمي البيع `cash_sale` و`credit_sale`،
 * فكل فواتير البيع كانت مستبعدة من التسوية وحركتها الناقصة ما كانتش هتتكتب أبدًا.
 */
const STOCK_TYPES = new Set(["cash_sale", "credit_sale", "purchase", "sale_return", "purchase_return"]);

export interface ReconcileMovement {
  invoiceId: string;
  productId: string;
  warehouseId: string | null;
  /** نفس إشارة `invoiceStockMovements`: موجب للشراء ومرتجع البيع، سالب للبيع ومرتجع الشراء. */
  qty: number;
  kind: "invoice";
}

export const movementKey = (m: { invoiceId?: string | null; productId: string; kind?: string }): string =>
  `${m.invoiceId ?? ""}:${m.productId}:${m.kind ?? "invoice"}`;

/** الحركات اللي المفروض تكون موجودة، من الفواتير نفسها. */
export function expectedInvoiceMovements(invoices: Invoice[], itemsByInvoice: Map<string, InvoiceItem[]>): ReconcileMovement[] {
  const out: ReconcileMovement[] = [];
  for (const inv of invoices) {
    if (!STOCK_TYPES.has(String(inv.invoice_type))) continue;
    const items = itemsByInvoice.get(inv.id) ?? inv.invoice_items ?? [];
    if (!items.length) continue;
    for (const m of invoiceStockMovements(inv, items)) {
      out.push({ invoiceId: inv.id, productId: m.productId, warehouseId: m.warehouseId ?? null, qty: m.qty, kind: "invoice" });
    }
  }
  return out;
}

/** المفاتيح اللي السجل على الجهاز شايلها بالفعل. */
export function recordedInvoiceMovements(log: StockLog[]): Set<string> {
  const seen = new Set<string>();
  for (const row of log) {
    if (row.kind !== "invoice") continue;
    if (!row.invoice_id) continue;
    seen.add(movementKey({ invoiceId: row.invoice_id, productId: row.product_id, kind: "invoice" }));
  }
  return seen;
}

/** الحركات الناقصة بس — اللي ليها مفتاح في السجل ما بتترجعش. */
export function missingInvoiceMovements(
  expected: ReconcileMovement[],
  recorded: Set<string>,
): ReconcileMovement[] {
  const out: ReconcileMovement[] = [];
  const seen = new Set<string>();
  for (const m of expected) {
    const key = movementKey(m);
    if (recorded.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

export interface ReconcileLine {
  productId: string;
  name: string;
  /** الرصيد اللي على الجهاز دلوقتي. */
  currentQty: number;
  /** الرصيد بعد ما الحركات الناقصة تتكتب. */
  afterQty: number;
  delta: number;
  movements: number;
}

/**
 * المقارنة اللي تتعرض **قبل** أي تطبيق: الصنف · الرصيد الحالي · بعد الإصلاح · الفرق.
 * ما بترجعش أي صنف ملهاش حركة ناقصة.
 */
export function reconcilePlan(products: Product[], missing: ReconcileMovement[]): ReconcileLine[] {
  const byProduct = new Map<string, { delta: number; movements: number }>();
  for (const m of missing) {
    const at = byProduct.get(m.productId) ?? { delta: 0, movements: 0 };
    at.delta += m.qty;
    at.movements += 1;
    byProduct.set(m.productId, at);
  }
  const lines: ReconcileLine[] = [];
  for (const p of products) {
    const found = byProduct.get(p.id);
    if (!found || !found.delta) continue;
    const current = Number(p.qty) || 0;
    lines.push({
      productId: p.id,
      name: p.name,
      currentQty: current,
      afterQty: Math.round((current + found.delta) * 1000) / 1000,
      delta: Math.round(found.delta * 1000) / 1000,
      movements: found.movements,
    });
  }
  return lines.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}
