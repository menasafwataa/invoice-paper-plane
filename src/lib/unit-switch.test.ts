import { describe, expect, it } from "vitest";
import { unitSwitchPrice, unitSwitchQty } from "./unit-switch";

/**
 * عيب ١٠٥: تبديل وحدة سطر المرتجع. كرتونة اتورّدت بـ٦٠٠ (٥٠ للقطعة) والكارت بقى سعر كرتونة ٧٠٠ —
 * تبديل السطر لقطع كان بيرجّع ٨٬٤٠٠ بدل ٧٬٢٠٠.
 */
const base = { isReturn: false, isPurchase: false, basePrice: 50, cartonPrice: 700 };

describe("سعر السطر بعد تبديل الوحدة", () => {
  it("سطر مرتجع: كرتونة ٦٠٠ ← قطعة = ٥٠ (مش سعر الكارت ٧٠٠ ÷ ١٢)", () => {
    const price = unitSwitchPrice({ ...base, price: 600, fromFactor: 12, toFactor: 1, isReturn: true });
    expect(price).toBe(50);
    // مبلغ المرتجع ما اتغيّرش: ١٢ قطعة × ٥٠ = ٦٠٠ زي ما اتدفع.
    expect(price * 12).toBe(600);
  });

  it("سطر مرتجع: قطعة ٥٠ ← كرتونة = ٦٠٠", () => {
    expect(unitSwitchPrice({ ...base, price: 50, fromFactor: 1, toFactor: 12, isReturn: true })).toBe(600);
  });

  it("سطر مرتجع مسعّر يدوي: ٦٥ للقطعة ← كرتونة = ٧٨٠ (سعره هو، مش سعر الصنف)", () => {
    expect(unitSwitchPrice({ ...base, price: 65, fromFactor: 1, toFactor: 12, isReturn: true })).toBe(780);
  });

  it("فاتورة شراء: السعر من سلسلة الشراء × المعامل، مش سعر بيع الكرتونة", () => {
    expect(unitSwitchPrice({ ...base, price: 50, fromFactor: 1, toFactor: 12, isPurchase: true, basePrice: 45 })).toBe(540);
  });

  it("فاتورة بيع: سعر بيع الكرتونة لو متسجل", () => {
    expect(unitSwitchPrice({ ...base, price: 50, fromFactor: 1, toFactor: 12 })).toBe(700);
  });

  it("فاتورة بيع من غير سعر كرتونة: سعر الوحدة × المعامل", () => {
    expect(unitSwitchPrice({ ...base, price: 50, fromFactor: 1, toFactor: 12, cartonPrice: 0 })).toBe(600);
  });

  it("رجوع للوحدة الأساسية: سعر الوحدة الأساسية", () => {
    expect(unitSwitchPrice({ ...base, price: 700, fromFactor: 12, toFactor: 1 })).toBe(50);
  });
});

/**
 * عيب التقريب في تبديل الوحدة (١٩ ديسمبر ٢٠٢٦): ٢ قطعة ← «كرتونة (١٢)» = ٠٫١٦٧، والرجوع «قطعة»
 * = ٠٫١٦٧ × ١٢ = ٢٫٠٠٤، والإجمالي ١٩٠٫٣٨ بدل ١٩٠. والـSQL بيحسب المخزون بـ`qty × unit_factor`،
 * فالتقريب يوصل للمخزون كمان.
 */
describe("الكمية بعد تبديل الوحدة", () => {
  it("٢ قطعة ← كرتونة (١٢): مش بتتقسم بدقة، فبنرفض بدل ما نقرّب", () => {
    const moved = unitSwitchQty({ qty: 2, fromFactor: 1, toFactor: 12 });
    expect(moved.exact).toBe(false);
  });

  it("٦ قطع ← كرتونة (١٢) = ٠٫٥ بالظبط، والرجوع ٦ من تاني", () => {
    const half = unitSwitchQty({ qty: 6, fromFactor: 1, toFactor: 12 });
    expect(half).toEqual({ qty: 0.5, exact: true });
    const back = unitSwitchQty({ qty: half.qty, fromFactor: 12, toFactor: 1 });
    expect(back).toEqual({ qty: 6, exact: true });
  });

  it("١ كرتونة ← قطعة = ١٢، والرجوع كرتونة = ١", () => {
    const pcs = unitSwitchQty({ qty: 1, fromFactor: 12, toFactor: 1 });
    expect(pcs).toEqual({ qty: 12, exact: true });
    expect(unitSwitchQty({ qty: pcs.qty, fromFactor: 1, toFactor: 12 })).toEqual({ qty: 1, exact: true });
  });

  it("نفس الوحدة: الكمية ما بتتغيّرش", () => {
    expect(unitSwitchQty({ qty: 2, fromFactor: 1, toFactor: 1 })).toEqual({ qty: 2, exact: true });
    expect(unitSwitchQty({ qty: 3, fromFactor: 12, toFactor: 12 })).toEqual({ qty: 3, exact: true });
  });

  it("كسر في وحدة الأساس: ٠٫٢٥ كجم ← كرتونة ١٠ = ٠٫٠٢٥ (بيتكتب بدقة)", () => {
    expect(unitSwitchQty({ qty: 0.25, fromFactor: 1, toFactor: 10 })).toEqual({ qty: 0.025, exact: true });
  });
});
