import type { Invoice, InvoiceItem, Product } from "./types";
import { readAll } from "./read-all";
import { writeOrQueue } from "./write-queue";
import { storedUserId } from "./auth-session";

/**
 * **فاتورة الشراء بتحدّث سعر شراء الصنف فورًا** (٢٦ ديسمبر ٢٠٢٦).
 *
 * قاعدة مينا المسجّلة (١٦ ديسمبر، ومؤكدة ٢٢ ديسمبر): «حفظ فاتورة الشراء بيحدّث سعر شراء الصنف
 * فورًا وأوفلاين، صافي بعد خصم السطر». القياس على الجهاز (فاتورة شراء ٠٠٠٠٢ · ١٠ × ٥٠ = ٥٠٠) طلّع
 * المخزون صح وسعر الشراء فضل صفر — يعني الفاتورة كانت بتحدّث الكمية بس.
 *
 * القواعد هنا:
 *   • آخر سعر شراء هو السعر — مش أعلى سعر ولا متوسط (زي `purchase-cost-backfill` بالحرف).
 *   • صافي بعد خصم السطر، وعلى الوحدة الأساسية: `price × (1 − discount/100) ÷ unit_factor`.
 *   • مرتجع الشراء **ما بيغيّرش** سعر الشراء: إرجاع بضاعة مش سعر شراء جديد.
 *   • صفر مش سعر: البند اللي سعره صفر بيتخطى، وما بنكتبش صفر على صنف عنده سعر.
 *   • الكتابة من نفس مسار الشاشة (`writeOrQueue` بعملية `product`) — فبتشتغل أوفلاين وبتظهر على
 *     الكارت فورًا، ولو الحفظ فشل مفيش سعر بيتغيّر.
 *   • بنود فواتير البيع القديمة وأرباح الشهور اللي فاتت **ما بتتلمسش** (قرار مينا، ١٦ ديسمبر ٢٠٢٦).
 */

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** سعر الوحدة الأساسية صافي بعد خصم السطر — نفس قاعدة السيرفر والتصليح. */
export function netUnitCost(line: Pick<InvoiceItem, "price" | "discount"> & { unit_factor?: number | null }): number {
  const price = Number(line.price) || 0;
  if (!(price > 0)) return 0;
  const discount = Math.min(Math.max(Number(line.discount) || 0, 0), 100);
  const factor = Number(line.unit_factor) || 1;
  const net = price * (1 - discount / 100);
  const unit = factor > 0 ? net / factor : net;
  return round3(unit);
}

/** الفاتورة دي بتحمل سعر شراء جديد؟ (مرتجع الشراء لأ) */
export function setsPurchaseCost(type: Invoice["invoice_type"] | string | null | undefined): boolean {
  return type === "purchase";
}

/**
 * بيكتب سعر الشراء على أصناف الفاتورة. بيرجّع عدد الأصناف اللي اتغيّر سعرها فعلًا.
 * مفيش أي كتابة لو مفيش بند بسعر، أو لو المستخدم مش معروف، أو لو السعر هو هو.
 */
export async function applyPurchaseCosts(
  invoice: Pick<Invoice, "invoice_type"> & { invoice_items?: InvoiceItem[] | null },
): Promise<number> {
  if (!setsPurchaseCost(invoice.invoice_type)) return 0;
  const uid = storedUserId();
  if (!uid) return 0;
  const lines = Array.isArray(invoice.invoice_items) ? invoice.invoice_items : [];
  const wanted = new Map<string, number>();
  for (const line of lines) {
    const id = line?.product_id;
    if (!id) continue;
    const cost = netUnitCost(line as never);
    if (cost > 0) wanted.set(id, cost);
  }
  if (wanted.size === 0) return 0;
  const products = (await readAll("products").catch(() => [])) as Product[];
  const byId = new Map(products.map((p) => [p.id, p]));
  let wrote = 0;
  for (const [id, cost] of wanted) {
    const product = byId.get(id);
    if (!product) continue;
    if (round3(Number(product.cost_price) || 0) === cost) continue;
    try {
      await writeOrQueue({
        op: "product",
        args: { id, payload: { ...product, cost_price: cost } as never, qtyBefore: null },
      });
      wrote += 1;
    } catch {
      /* الحفظ بيقول فشله بنفسه؛ ما بنكتبش سعر على صنف ما اتحفظش */
    }
  }
  return wrote;
}
