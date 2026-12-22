import { describe, expect, it } from "vitest";
import { invoiceStockMovements, productDeltas } from "./local-ledger";
import { productMovements, stockSign } from "./accounting";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **اتجاه المخزون في المرتجعات** (٢٢ ديسمبر ٢٠٢٦، مينا: «مرتجع الشراء ومرتجع البيع بيأثروا على المخزون»).
 *
 * القاعدة اللي لازم تتنفذ في الحساب وفي الشاشة:
 * - **مرتجع شراء** (بنرجّع للمورد) → المخزون **ينقّص**
 * - **مرتجع بيع** (العميل بيرجّع) → المخزون **يزيد**
 *
 * الاختبار بيشتغل على الدالة اللي الشاشة والحفظ بيستخدموها فعلًا (`invoiceStockMovements` /
 * `productDeltas` / `productMovements`)، مش على حساب مكتوب هنا.
 */
const line = (qty: number): InvoiceItem => ({ id: "l1", invoice_id: "i1", product_id: "p1", qty } as unknown as InvoiceItem);

function apply(qty: number, type: string, delta: number): number {
  const invoice = { invoice_type: type, warehouse_id: null } as unknown as Invoice;
  const movements = invoiceStockMovements(invoice, [line(qty)]);
  const change = productDeltas(movements).get("p1") ?? 0;
  return delta + change;
}

describe("اتجاه المخزون في المرتجعات", () => {
  it("صنف بـ١٠ قطع: مرتجع شراء ٣ → ٧", () => {
    expect(apply(3, "purchase_return", 10)).toBe(7);
  });

  it("وبعدها مرتجع بيع ٢ → ٩ (المرتجع للعميل بيرجّع البضاعة)", () => {
    expect(apply(2, "sale_return", 7)).toBe(9);
  });

  it("نفس المثال من ١٠: مرتجع بيع ٢ → ١٢", () => {
    expect(apply(2, "sale_return", 10)).toBe(12);
  });

  it("البيع والشراء العاديين زي ما هما: شراء ٥ يزوّد، بيع ٤ ينقّص", () => {
    expect(apply(5, "purchase", 10)).toBe(15);
    expect(apply(4, "cash_sale", 10)).toBe(6);
  });

  it("شاشة حركة الصنف بتعرض نفس الاتجاه: مرتجع الشراء خارج، ومرتجع البيع داخل", () => {
    const inv = (type: string, qty: number) =>
      ({ id: `i-${type}`, number: null, invoice_type: type, created_at: "2026-12-22T10:00:00Z", invoice_items: [line(qty)] }) as unknown as Invoice;
    const purchaseReturn = productMovements("p1", [inv("purchase_return", 3)]).find((m) => m.type === "purchase_return");
    const saleReturn = productMovements("p1", [inv("sale_return", 2)]).find((m) => m.type === "sale_return");
    expect(purchaseReturn?.outQty).toBe(3);
    expect(purchaseReturn?.inQty).toBe(0);
    expect(saleReturn?.inQty).toBe(2);
    expect(saleReturn?.outQty).toBe(0);
  });

  it("الاتجاه جاي من دالة واحدة", () => {
    expect(stockSign("purchase")).toBe(1);
    expect(stockSign("sale_return")).toBe(1);
    expect(stockSign("cash_sale")).toBe(-1);
    expect(stockSign("purchase_return")).toBe(-1);
  });
});
