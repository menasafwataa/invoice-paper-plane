import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { applyInvoiceStockToDevice } from "./invoice-cache";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **فاتورة الشراء بتزوّد المخزون على الجهاز لحظة الحفظ — من غير نت** (٢٢ ديسمبر ٢٠٢٦).
 *
 * الاختبار بيمشي على نفس الدالة اللي مسار الحفظ بينده عليها (`applyInvoiceStockToDevice`، من
 * `new-invoice.tsx`)، على كاش الجهاز مباشرة. **مفيش أي شبكة في المسار**: الدالة بتعدّل قايمة
 * الأصناف اللي على الموبايل.
 */
const KEY = ["products"];
const qtyNow = (qc: QueryClient) => (qc.getQueryData(KEY) as Array<{ qty: number }>)[0]?.qty;
const item = (qty: number) => ({ product_id: "p1", qty, unit_factor: 1 }) as unknown as InvoiceItem;
const purchase = { id: "inv-p", invoice_type: "purchase", warehouse_id: null } as unknown as Invoice;

describe("شراء بيزوّد المخزون على الجهاز", () => {
  it("صنف صفر + شراء ١٠ = ١٠", () => {
    const qc = new QueryClient();
    qc.setQueryData(KEY, [{ id: "p1", qty: 0 }]);
    applyInvoiceStockToDevice(qc, purchase, [item(10)]);
    expect(qtyNow(qc)).toBe(10);
  });

  it("وبعدها بيع ٣ = ٧، ومرتجع شراء ٢ = ٥", () => {
    const qc = new QueryClient();
    qc.setQueryData(KEY, [{ id: "p1", qty: 0 }]);
    applyInvoiceStockToDevice(qc, purchase, [item(10)]);
    applyInvoiceStockToDevice(qc, { id: "inv-s", invoice_type: "cash_sale", warehouse_id: null } as unknown as Invoice, [item(3)]);
    expect(qtyNow(qc)).toBe(7);
    applyInvoiceStockToDevice(qc, { id: "inv-r", invoice_type: "purchase_return", warehouse_id: null } as unknown as Invoice, [item(2)]);
    expect(qtyNow(qc)).toBe(5);
  });
});
