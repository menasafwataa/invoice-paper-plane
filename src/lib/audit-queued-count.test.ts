import { describe, expect, it } from "vitest";
import { auditBooks, countWritesAsLog } from "./balance-audit";
import type { Invoice, Product } from "./types";

/**
 * **«فحص الأرصدة» لازم يشوف الجرد اللي لسه في الطابور** (٢١ ديسمبر ٢٠٢٦).
 *
 * الجرد بيحط رقمه في قايمة الأصناف ويسيب حركته في الطابور. من غير سطور الطابور، الفحص بيعدّ كل صنف
 * اتجرد «رصيده ≠ مجموع حركاته» — يعني الأداة اللي بنقيس بيها بتقول رقم غلط.
 */
const product = (qty: number) =>
  ({ id: "p1", name: "صنف مجرّب", unit: "قطعة", qty, cost_price: 10, sale_price: 20, min_qty: 0, code: null }) as unknown as Product;

const sale = (qty: number) =>
  ({
    id: "i1",
    number: 1,
    invoice_type: "credit_sale",
    party_name: "عميل",
    created_at: "2026-12-20T10:00:00Z",
    total: qty * 20,
    discount: 0,
    extra_total: 0,
    stock_applied: true,
    invoice_items: [
      { id: "l1", product_id: "p1", product_name: "صنف مجرّب", unit: "قطعة", qty, price: 20, total: qty * 20, unit_factor: 1, promo_kind: null },
    ],
  }) as unknown as Invoice;

// صنف اتجرد: كان −١٢ واتكتب ٠ (الحركة لسه في الطابور)
const queued = countWritesAsLog([{ op: "stock_count", args: { id: "p1", qty: 0, base: -12 } }]);

describe("فحص الأرصدة مع جرد في الطابور", () => {
  it("حركة الجرد اللي في الطابور بتتحوّل لسطر في السجل بالرقمين", () => {
    expect(queued).toEqual([{ product_id: "p1", qty_before: -12, qty_after: 0, kind: "count" }]);
  });

  it("مع سطر الطابور: الرصيد ٠ = مجموع الحركات (−١٢ فاتورة + ١٢ جرد) — مفيش فرق", () => {
    const r = auditBooks({ products: [product(0)], invoices: [sale(12)], log: queued });
    expect(r.issues.some((i) => i.kind === "stock-mismatch")).toBe(false);
  });

  it("من غير سطر الطابور: نفس البيانات بتطلع «رصيد ≠ مجموع الحركات» — وده اللي كان بيحصل", () => {
    const r = auditBooks({ products: [product(0)], invoices: [sale(12)], log: [] });
    const m = r.issues.find((i) => i.kind === "stock-mismatch");
    expect(m).toBeTruthy();
    expect(m!.detail).toContain("−12");
  });

  it("كتابات مش جرد ما بتتحوّلش لسطور جرد", () => {
    expect(countWritesAsLog([{ op: "transfer", args: { id: "p1", qty: 5 } }])).toEqual([]);
    expect(countWritesAsLog([])).toEqual([]);
  });
});
