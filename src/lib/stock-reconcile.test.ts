import { describe, expect, it } from "vitest";
import type { Invoice, InvoiceItem, Product, StockLog } from "./types";
import { expectedInvoiceMovements, missingInvoiceMovements, recordedInvoiceMovements, reconcilePlan } from "./stock-reconcile";

/**
 * إصلاح المخزون على الجهاز (٢٢ ديسمبر ٢٠٢٦): كل فاتورة مؤثرة ليها حركة، والحركة بتتكتب مرة واحدة
 * بس، واللي موجود ما بيتلمسش.
 */

const inv = (id: string, type: string, items: InvoiceItem[]): Invoice =>
  ({ id, invoice_type: type, warehouse_id: null, created_at: "2026-12-20T10:00:00Z", invoice_items: items }) as unknown as Invoice;
const line = (productId: string, qty: number, factor = 1): InvoiceItem =>
  ({ id: `l-${productId}`, product_id: productId, qty, unit_factor: factor }) as unknown as InvoiceItem;
const logged = (invoiceId: string, productId: string, qty: number): StockLog =>
  ({ id: `m-${invoiceId}-${productId}`, product_id: productId, invoice_id: invoiceId, kind: "invoice", qty_before: 0, qty_after: qty, delta: qty, note: null, reference: null, created_at: "2026-12-20T10:00:00Z" }) as StockLog;

const itemsOf = (invoices: Invoice[]) =>
  new Map(invoices.map((i) => [i.id, (i.invoice_items ?? []) as InvoiceItem[]]));

describe("إصلاح المخزون", () => {
  it("فاتورة شراء ملهاش حركة: حركة واحدة ناقصة بإشارة موجبة", () => {
    const invoices = [inv("i1", "purchase", [line("p1", 10)])];
    const missing = missingInvoiceMovements(expectedInvoiceMovements(invoices, itemsOf(invoices)), new Set());
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ invoiceId: "i1", productId: "p1", qty: 10, kind: "invoice" });
  });

  it("فاتورة بيع: الإشارة سالبة", () => {
    const invoices = [inv("i2", "cash_sale", [line("p1", 3)])];
    const missing = missingInvoiceMovements(expectedInvoiceMovements(invoices, itemsOf(invoices)), new Set());
    expect(missing[0]?.qty).toBe(-3);
  });

  it("فاتورة ليها حركة بالفعل: ما بتترجعش تاني (تشغيل تاني = صفر)", () => {
    const invoices = [inv("i1", "purchase", [line("p1", 10)])];
    const recorded = recordedInvoiceMovements([logged("i1", "p1", 10)]);
    expect(missingInvoiceMovements(expectedInvoiceMovements(invoices, itemsOf(invoices)), recorded)).toHaveLength(0);
  });

  it("حركة الجرد واليدوي مش حركة فاتورة: ما بتحجبش الإصلاح", () => {
    const invoices = [inv("i1", "purchase", [line("p1", 10)])];
    const count = { ...logged("", "p1", 99), kind: "count", invoice_id: null } as StockLog;
    const recorded = recordedInvoiceMovements([count]);
    expect(missingInvoiceMovements(expectedInvoiceMovements(invoices, itemsOf(invoices)), recorded)).toHaveLength(1);
  });

  it("المقارنة: الرصيد الحالي · بعد الإصلاح · الفرق", () => {
    const products = [{ id: "p1", name: "صنف", qty: 5 } as Product];
    const plan = reconcilePlan(products, [{ invoiceId: "i1", productId: "p1", warehouseId: null, qty: 10, kind: "invoice" }]);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ productId: "p1", currentQty: 5, afterQty: 15, delta: 10, movements: 1 });
  });

  it("الصنف اللي ملهاش حركة ناقصة ما بيظهرش في المقارنة", () => {
    const products = [{ id: "p1", name: "صنف", qty: 5 } as Product, { id: "p2", name: "تاني", qty: 7 } as Product];
    const plan = reconcilePlan(products, [{ invoiceId: "i1", productId: "p1", warehouseId: null, qty: 10, kind: "invoice" }]);
    expect(plan.map((l) => l.productId)).toEqual(["p1"]);
  });
});
