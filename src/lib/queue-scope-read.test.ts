import { describe, expect, it } from "vitest";
import { applyPendingStock, pendingAsInvoices } from "./pending";
import { readDeviceQueue } from "./stock-onhand";
import type { Product } from "./types";

/**
 * **الطابور بيتقرا بمعرّفه مش بنطاق واحد** (٢٤ ديسمبر ٢٠٢٦، من ملف تخزين المراجع).
 *
 * الفاتورة كانت مكتوبة تحت `oqueue-v2:<uid>:local-company-…`؛ و`readQueue` بتقرا مفتاح نطاق واحد،
 * فلو النطاق اختلف الطابور يبان فاضي والبيع ما بيتحسبش — الأصناف ٢٠ وحركة الصنف ١٨. الحارس ده
 * بيحط الفاتورة تحت نطاق وبيقراها من القايمة الكاملة، ويتأكد إن الرصيد بقى ١٨.
 */
const UID = "local-test";
const product = { id: "p1", name: "صنف", qty: 20, unit: "قطعة", cost_price: 25, sale_price: 60, created_at: "2026-12-24T01:00:00.000Z" } as unknown as Product;
const row = {
  localId: "inv-1",
  local: true,
  createdAt: 1798074413026,
  invoice: {
    invoice_type: "cash_sale", party_id: "c1", party_name: "عميل", subtotal: 120, discount: 0,
    total: 120, paid_amount: 120, number: "L-CS-00001", created_at: "2026-12-24T01:06:53.020Z", warehouse_id: null,
  },
  items: [{ product_id: "p1", qty: 2, price: 60, total: 120, unit_factor: 1, unit_cost: 50 }],
};

describe("قراءة الطابور تحت نطاق مختلف", () => {
  it("القايمة الكاملة بتلاقي الفاتورة والبيع بيتحسب (٢٠ ← ١٨)", () => {
    localStorage.clear();
    localStorage.setItem(`oqueue-v2:${UID}:local-company-x`, JSON.stringify([row]));
    const queue = readDeviceQueue(UID);
    expect(queue.length).toBe(1);
    const pending = pendingAsInvoices(queue as never);
    expect(pending.length).toBe(1);
    const out = applyPendingStock([product], pending, [] as never, queue as never)[0]!;
    expect(out.qty).toBe(18);
  });
});
