import { describe, expect, it } from "vitest";
import { stockDeltaForInvoice, qtyAfterDelta } from "./local-products";

/**
 * **فرق المخزون عند الحفظ** (٢٢ ديسمبر ٢٠٢٦): الحركة بتتحسب من بنود الفاتورة بالوحدة الأساسية.
 * السلوك المقيس: شراء ومرتجع بيع بيزوّدوا، بيع ومرتجع شراء بينقصوا، والمعامل بيتضرب.
 */
describe("فرق المخزون عند الحفظ", () => {
  const lines = [
    { product_id: "p1", qty: 2, unit_factor: 12 },
    { product_id: "p1", qty: 3, unit_factor: 1 },
    { product_id: "p2", qty: 1, unit_factor: 1 },
  ];

  it("شراء = زيادة، والوحدة بتتضرب في معاملها", () => {
    const d = stockDeltaForInvoice("purchase", lines);
    expect(d.get("p1")).toBe(27); // 2×12 + 3×1
    expect(d.get("p2")).toBe(1);
  });

  it("بيع = نقص، ومرتجع بيع = زيادة، ومرتجع شراء = نقص", () => {
    expect(stockDeltaForInvoice("cash_sale", lines).get("p1")).toBe(-27);
    expect(stockDeltaForInvoice("credit_sale", lines).get("p1")).toBe(-27);
    expect(stockDeltaForInvoice("sale_return", lines).get("p1")).toBe(27);
    expect(stockDeltaForInvoice("purchase_return", lines).get("p1")).toBe(-27);
  });

  it("المعامل الغائب أو الصفر بيتعامل كواحد، والسطر بلا صنف بيتشال", () => {
    const d = stockDeltaForInvoice("purchase", [
      { product_id: "p3", qty: 4, unit_factor: null as never },
      { product_id: null as never, qty: 9, unit_factor: 1 },
    ]);
    expect(d.get("p3")).toBe(4);
    expect(d.size).toBe(1);
  });

  it("الرقم الجديد بيتحسب صح، والسالب بيرفض", () => {
    expect(qtyAfterDelta(100, 27)).toBe(127);
    expect(qtyAfterDelta(100, -27)).toBe(73);
    expect(() => qtyAfterDelta(5, -6)).toThrow();
  });
});
