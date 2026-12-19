import { describe, expect, it } from "vitest";
import { stockDeltaBetween } from "./accounting";

/**
 * تعديل فاتورة محفوظة أوفلاين لازم يعدّل المخزون بالفرق (٢٠ ديسمبر ٢٠٢٦).
 *
 * الفاتورة الأصلية `stock_applied=true` يعني كميتها متضمّنة في `products.qty`، فتغيير الكمية كان
 * بيغيّر التاريخ بس: الفاتورة تقول ٥ مبيعة والمخزون يقول ١٠٠.
 */
const line = (product_id: string, qty: number, unit_factor = 1) => ({ product_id, qty, unit_factor });

describe("فرق المخزون في تعديل الفاتورة", () => {
  it("بيع ٣ → ٥: المخزون ينقص ٢", () => {
    expect(stockDeltaBetween("credit_sale", [line("p1", 3)], [line("p1", 5)])).toEqual([{ product_id: "p1", delta: -2 }]);
  });

  it("بيع ٣ → ١: المخزون يرجع ٢", () => {
    expect(stockDeltaBetween("credit_sale", [line("p1", 3)], [line("p1", 1)])).toEqual([{ product_id: "p1", delta: 2 }]);
  });

  it("شراء ٢ → ٤: المخزون يزيد ٢", () => {
    expect(stockDeltaBetween("purchase", [line("p1", 2)], [line("p1", 4)])).toEqual([{ product_id: "p1", delta: 2 }]);
  });

  it("الوحدة بتتحسب: كرتونة (١٢) ١ → ٢ = ١٢ قطعة", () => {
    expect(stockDeltaBetween("credit_sale", [line("p1", 1, 12)], [line("p1", 2, 12)])).toEqual([{ product_id: "p1", delta: -12 }]);
  });

  it("من غير تغيير: مفيش حركة", () => {
    expect(stockDeltaBetween("credit_sale", [line("p1", 3)], [line("p1", 3)])).toEqual([]);
  });

  it("صنف اتشال من الفاتورة: كامل كميته بترجع", () => {
    expect(stockDeltaBetween("credit_sale", [line("p1", 3), line("p2", 2)], [line("p1", 3)])).toEqual([{ product_id: "p2", delta: 2 }]);
  });
});
