import { describe, expect, it } from "vitest";
import { applyPendingStock, mergePendingProducts, pendingAsInvoices, pendingAsProducts } from "./pending";
import type { Product } from "./types";

/**
 * **صنف جديد لسه في طابور الكتابة + فاتورة بيع في طابور الفواتير** (٢٤ ديسمبر ٢٠٢٦).
 *
 * ده بالحرف اللي شافه المراجع: الصنف مش في الميرور (`data` فاضية)، هو في `owrites-v1` بكمية ٢٠،
 * والفاتورة في `oqueue-v2`. الحساب القديم كان بيدوّر على الصنف في `data` فميلاقيهوش، والبيع ما
 * بيتحسبش، وبعدها الصنف يتضاف بـ٢٠. الحارس ده بيثبت إن الترتيب الصح (ضم الطابور الأول) بيدي ١٨.
 */
const queuedProduct = {
  id: "p1", name: "صنف تجربة", qty: 20, unit: "قطعة", cost_price: 50, sale_price: 60,
  created_at: "2026-12-24T01:00:00.000Z", pending: true, lastError: null,
} as unknown as Product;
const queuedInvoice = {
  localId: "inv-1", local: true, createdAt: 1798074413026,
  invoice: {
    invoice_type: "cash_sale", party_id: "c1", party_name: "عميل", subtotal: 120, discount: 0,
    total: 120, paid_amount: 120, number: "L-CS-00001", created_at: "2026-12-24T01:06:53.020Z", warehouse_id: null,
  },
  items: [{ product_id: "p1", qty: 2, price: 60, total: 120, unit_factor: 1, unit_cost: 50 }],
};

describe("صنف في طابور الكتابة + بيع في طابور الفواتير", () => {
  it("الرصيد ١٨ مش ٢٠", () => {
    const queue = [queuedInvoice] as never;
    const writes = [{ op: "product", args: { id: null, payload: queuedProduct, qtyBefore: null }, clientId: "p1", createdAt: 1 }] as never;
    const pending = pendingAsInvoices(queue);
    // الترتيب الصح: الصنف يدخل القايمة الأول، وبعدها الحركات.
    const withItems = mergePendingProducts([], pendingAsProducts(writes));
    expect(withItems.length).toBe(1);
    const out = applyPendingStock(withItems, pending, writes, queue)[0]!;
    expect(out.qty).toBe(18);
  });

  it("ولو الترتيب القديم (الحساب على الميرور الفاضي) الصنف يطلع ٢٠ — ده العيب", () => {
    const queue = [queuedInvoice] as never;
    const writes = [{ op: "product", args: { id: null, payload: queuedProduct, qtyBefore: null }, clientId: "p1", createdAt: 1 }] as never;
    const pending = pendingAsInvoices(queue);
    const old = mergePendingProducts(applyPendingStock([], pending, writes, queue), pendingAsProducts(writes));
    expect(old[0]!.qty).toBe(20);
  });
});
