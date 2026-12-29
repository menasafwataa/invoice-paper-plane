import { describe, expect, it } from "vitest";
import { unitSwitchPrice } from "./unit-switch";

/**
 * **اتفاق العميل يكسب على سعر الكرتونة المعلن** (٢٩ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * القايمة سعر وحدة أساس. سطر الكرتونة كان بياخد `unit2_price` المعلن، فتبديل الوحدة كان بيلغي
 * اتفاق العميل: قايمة ١٥ × ١٢ = ١٨٠ قصاد كرتونة معلنة ٢٤٠ — ٦٠ ج.م على كل كرتونة.
 *
 * نفس ترتيب `openingPrice`: القايمة، وبعدها سعر الكرتونة، وبعدها سعر الوحدة × المعامل.
 */
const base = { price: 15, fromFactor: 1, toFactor: 12, isReturn: false, isPurchase: false, basePrice: 15, cartonPrice: 240 };

describe("سعر الكرتونة مع قايمة أسعار", () => {
  it("قايمة ١٥ × معامل ١٢ = ١٨٠، مش الكرتونة المعلنة ٢٤٠", () => {
    expect(unitSwitchPrice({ ...base, listPrice: 15 })).toBe(180);
  });

  it("بلا قايمة: سعر الكرتونة المعلن زي ما هو", () => {
    expect(unitSwitchPrice({ ...base, listPrice: 0 })).toBe(240);
    expect(unitSwitchPrice({ ...base, listPrice: null })).toBe(240);
  });

  it("بلا قايمة وبلا سعر كرتونة: سعر الوحدة × المعامل", () => {
    expect(unitSwitchPrice({ ...base, cartonPrice: 0, basePrice: 20, listPrice: 0 })).toBe(240);
  });

  it("رجوع من الكرتونة للوحدة الأساسية: سعر الوحدة (القايمة)", () => {
    expect(unitSwitchPrice({ ...base, price: 180, fromFactor: 12, toFactor: 1, listPrice: 15 })).toBe(15);
  });

  it("سطر المرتجع ما بيتغيّرش بالقايمة — بيفضل سعر الفاتورة الأصلية", () => {
    expect(
      unitSwitchPrice({ price: 240, fromFactor: 12, toFactor: 1, isReturn: true, isPurchase: false, basePrice: 20, cartonPrice: 240, listPrice: 15 }),
    ).toBe(20);
  });

  it("الشراء مالوش قايمة أسعار بيع", () => {
    expect(
      unitSwitchPrice({ price: 20, fromFactor: 1, toFactor: 12, isReturn: false, isPurchase: true, basePrice: 20, cartonPrice: 240, listPrice: 15 }),
    ).toBe(240);
  });
});
