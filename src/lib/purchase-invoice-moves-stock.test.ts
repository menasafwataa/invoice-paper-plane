import { describe, expect, it } from "vitest";
import { applySavedStockAfterCounts, documentStockMap } from "./stock-onhand";

/**
 * **فاتورة الشراء بتزوّد المخزون** (٢٤ ديسمبر ٢٠٢٦، مينا: «فواتير الشراء مش بتزوّد البضاعة في المخزون»).
 *
 * القاعدة (٢٢ ديسمبر، بموافقة مينا): المخزون بيتحرك **لحظة الحفظ**، والرصيد المعروض بيتحسب من
 * المستندات وقت العرض (`APPLY_STOCK_ON_SAVE = false`، فـ`products.qty` بيفضل الافتتاحي).
 *
 * التست ده بيقيس نفس الدالة اللي شاشة الأصناف بتقرا منها، بالاتجاهين: شراء بيزوّد، بيع ومرتجع شراء
 * بينقصوا، ومعامل الوحدة (كرتونة ×١٢) بيتحسب. لو حد رجّع الشراء لبره الحساب، التست بيفشل.
 */
const line = (qty: number, factor = 1) => ({ product_id: "p1", qty, unit_factor: factor, price: 10, total: qty * 10, discount: 0, unit: null });
const inv = (id: string, type: string, qty: number, factor = 1) =>
  ({ id, invoice_type: type, invoice_items: [line(qty, factor)], stock_applied: false, created_at: "2026-12-24T10:00:00Z" }) as never;
const products = () => [{ id: "p1", qty: 0, name: "صنف" }] as never;
const qtyOf = (out: unknown) => (out as Array<{ qty: number }>)[0]!.qty;

describe("فاتورة الشراء بتحرّك المخزون (نفس دالة الشاشة)", () => {
  it("شراء ١٠ على صنف رصيده ٠ ← ١٠", () => {
    expect(documentStockMap(products(), [inv("i1", "purchase", 10)]).get("p1")).toBe(10);
    expect(qtyOf(applySavedStockAfterCounts(products(), [inv("i1", "purchase", 10)], new Map()))).toBe(10);
  });

  it("شراء ١٠ ثم بيع ٢ ← ٨", () => {
    const docs = [inv("i1", "purchase", 10), inv("i2", "cash_sale", 2)];
    expect(documentStockMap(products(), docs).get("p1")).toBe(8);
    expect(qtyOf(applySavedStockAfterCounts(products(), docs, new Map()))).toBe(8);
  });

  it("شراء ١٠ ومرتجع شراء ٣ ← ٧ (المرتجع بيطلّع بضاعة)", () => {
    const docs = [inv("i1", "purchase", 10), inv("i2", "purchase_return", 3)];
    expect(documentStockMap(products(), docs).get("p1")).toBe(7);
    expect(qtyOf(applySavedStockAfterCounts(products(), docs, new Map()))).toBe(7);
  });

  it("شراء ٥ كراتين × معامل ١٢ ← ٦٠ قطعة", () => {
    expect(documentStockMap(products(), [inv("i1", "purchase", 5, 12)]).get("p1")).toBe(60);
    expect(qtyOf(applySavedStockAfterCounts(products(), [inv("i1", "purchase", 5, 12)], new Map()))).toBe(60);
  });

  it("الشراء اللي قبل الجرد ما بيتحسبش فوق العدّ", () => {
    const docs = [inv("i1", "purchase", 10)];
    // العدّ اتعمل بعد الفاتورة: الرصيد يبدأ من المعدود، مش من ١٠ فوقه.
    const counted = [{ id: "p1", qty: 4, name: "صنف" }] as never;
    const after = new Map([["p1", Date.parse("2026-12-24T12:00:00Z")]]);
    expect(qtyOf(applySavedStockAfterCounts(counted, docs, after))).toBe(4);
  });
});
