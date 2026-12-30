import { describe, expect, it } from "vitest";
import { purchaseCostOrNull, shownPurchaseCost } from "./last-purchase-cost";

/**
 * **«الشراء: ٠ ج.م» مش رقم** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩): شاشة الأسعار كانت بتطبع صفر لصنف كارت
 * الصنف بيقول عليه «مش مسجّل». صفر = مفيش سعر مسجّل، والشاشة تكتب «مش مسجّل».
 */
describe("سعر الشراء المعروض", () => {
  it("صنف من غير سعر ولا فاتورة شراء: null مش صفر", () => {
    const shown = shownPurchaseCost({ id: "p1", cost_price: 0 }, new Map());
    expect(shown.value).toBe(0);
    expect(purchaseCostOrNull(shown)).toBeNull();
  });

  it("سعر على الكارت: الرقم زي ما هو", () => {
    expect(purchaseCostOrNull(shownPurchaseCost({ id: "p1", cost_price: 55 }, null))).toBe(55);
  });

  it("السعر من آخر فاتورة شراء: بيتعرض", () => {
    const shown = shownPurchaseCost({ id: "p1", cost_price: null }, new Map([["p1", 42]]));
    expect(shown.fromInvoices).toBe(true);
    expect(purchaseCostOrNull(shown)).toBe(42);
  });
});
