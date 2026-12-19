import { describe, expect, it } from "vitest";
import { piecesTotal } from "./accounting";

/**
 * «القطع» في الفاتورة = الكمية × معامل الوحدة (٢٠ ديسمبر ٢٠٢٦).
 *
 * فاتورة ٢ كرتونة (١٢ قطعة) كانت تعرض «القطع: ٢» والمخزون بيتحرك ٢٤ — رقمين لنفس الفاتورة.
 */
describe("إجمالي القطع", () => {
  it("٢ كرتونة (١٢) = ٢٤ قطعة", () => {
    expect(piecesTotal([{ qty: 2, unit_factor: 12 }])).toBe(24);
  });

  it("سطر قطع + سطر كرتونة", () => {
    expect(piecesTotal([{ qty: 5, unit_factor: 1 }, { qty: 2, unit_factor: 12 }])).toBe(29);
  });

  it("سطر بعد التبديل: ٠٫١٦٧ كرتونة = ٢ قطعة (اللي بيتعرض جنب الكمية)", () => {
    expect(piecesTotal([{ qty: 0.167, unit_factor: 12 }])).toBe(2);
  });

  it("معامل ناقص = وحدة أساس", () => {
    expect(piecesTotal([{ qty: 3 }, { qty: 1, unit_factor: null }])).toBe(4);
  });
});
