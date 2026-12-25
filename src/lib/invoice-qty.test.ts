import { describe, expect, it } from "vitest";
import { totalQtyLabel } from "./invoice-qty";

/** **مجموع الكميات تحت رقم الفاتورة** (٢٥ ديسمبر ٢٠٢٦، vc281): ١٠ + ٥ = ١٥. */
describe("مجموع كميات الفاتورة", () => {
  it("١٠ قطع + ٥ قطع = ١٥", () => {
    expect(totalQtyLabel([{ qty: 10, unit: "قطعة" }, { qty: 5, unit: "قطعة" }])).toBe("15");
  });

  it("وحدتين مختلفتين ⇒ مفيش رقم (مش جمع غلط)", () => {
    expect(totalQtyLabel([{ qty: 2, unit: "كرتونة" }, { qty: 5, unit: "قطعة" }])).toBeNull();
  });

  it("فاتورة فاضية ⇒ مفيش رقم", () => {
    expect(totalQtyLabel([])).toBeNull();
  });
});
