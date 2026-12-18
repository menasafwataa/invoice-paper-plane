import { describe, expect, it } from "vitest";
import { stockInSecondUnitText, unitPreviewText, unitPreviewWarning } from "./unit-preview";

/**
 * معاينة الوحدة في شاشة الصنف (مينا، ١٦ ديسمبر ٢٠٢٦).
 *
 * «استربس اطياب» رصيده نزل ٣ بدل ٦ لأن معامل ٠٫٥ اتكتب في خانة الوحدة التانية من غير ما حد
 * يشوف معناه. الشاشة لازم تقول بالكلام إيه اللي هيتسجل، وتحذّر لو المعامل أصغر من الأساسية —
 * تحذير مش منع، لأن الكيس نص كيلو إعداد صح.
 */
describe("معاينة الوحدة التانية", () => {
  it("بتكتب المعامل بالكلام: ١ كرتونة = ١٢ قطعة", () => {
    expect(unitPreviewText({ baseUnit: "قطعة", secondName: "كرتونة", factor: 12 })).toBe("1 كرتونة = 12 قطعة");
  });

  it("من غير اسم وحدة تانية مفيش سطر", () => {
    expect(unitPreviewText({ baseUnit: "قطعة", secondName: "  ", factor: 12 })).toBeNull();
  });

  it("من غير معامل صحيح مفيش سطر", () => {
    expect(unitPreviewText({ baseUnit: "قطعة", secondName: "كرتونة", factor: 0 })).toBeNull();
    expect(unitPreviewText({ baseUnit: "قطعة", secondName: "كرتونة", factor: Number.NaN })).toBeNull();
  });

  it("معامل أصغر من ١ بيطلع تحذير بالكلام، مش منع", () => {
    const w = unitPreviewWarning(0.5);
    expect(w).toContain("أصغر من الأساسية");
    expect(w).toContain("نص كيلو");
    expect(unitPreviewWarning(1)).toBeNull();
    expect(unitPreviewWarning(12)).toBeNull();
  });
});

describe("الرصيد بالوحدة التانية", () => {
  it("١٠ قطعة ومعامل ١٢ = ٠٫٨٣ كرتونة", () => {
    expect(stockInSecondUnitText({ qty: 10, baseUnit: "قطعة", secondName: "كرتونة", factor: 12 })).toBe(
      "الرصيد 10 قطعة = 0.83 كرتونة",
    );
  });

  it("٦٠ قطعة ومعامل ١٢ = ٥ كرتونة بالظبط", () => {
    expect(stockInSecondUnitText({ qty: 60, baseUnit: "قطعة", secondName: "كرتونة", factor: 12 })).toBe(
      "الرصيد 60 قطعة = 5 كرتونة",
    );
  });

  it("رصيد صفر أو سالب أو معامل ناقص: مفيش سطر", () => {
    expect(stockInSecondUnitText({ qty: 0, baseUnit: "قطعة", secondName: "كرتونة", factor: 12 })).toBeNull();
    expect(stockInSecondUnitText({ qty: -5, baseUnit: "قطعة", secondName: "كرتونة", factor: 12 })).toBeNull();
    expect(stockInSecondUnitText({ qty: 10, baseUnit: "قطعة", secondName: "كرتونة", factor: 0 })).toBeNull();
  });
});
