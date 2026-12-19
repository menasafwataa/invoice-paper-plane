import { describe, expect, it } from "vitest";
import { baseToTyped, countLine, keptOnly, stocktakeSummary, stocktakeValue, typedToBase } from "./stocktake";

/**
 * الجرد بالوحدات (مينا، ١٦ ديسمبر ٢٠٢٦: «الجرد وحركة الاصناف ما اتظبطتش»).
 *
 * شاشة الجرد كانت بتسأل بالوحدة الأساسية بس وبتسجّل الرقم زي ما هو: صنف معامله ١٢، عدّ ٣ كراتين
 * وكتب ٣ ⇒ الرصيد يبقى ٣ قطع بدل ٣٦. القاعدة: اللي بيتكتب بيتحوّل للوحدة الأساسية قبل الحفظ،
 * والفرق يظهر قبل الاعتماد.
 */
const carton = { baseUnit: "قطعة", secondName: "كرتونة", factor: 12 };

describe("تحويل العدّ للوحدة الأساسية", () => {
  it("٣ كراتين معاملها ١٢ = ٣٦ قطعة", () => {
    expect(typedToBase(3, "second", 12)).toBe(36);
  });

  it("٣ بالوحدة الأساسية = ٣ قطع", () => {
    expect(typedToBase(3, "base", 12)).toBe(3);
  });

  it("العرض في الخانة بيرجع لنفس الرقم اللي اتكتب", () => {
    expect(baseToTyped(36, "second", 12)).toBe(3);
    expect(baseToTyped(36, "base", 12)).toBe(36);
  });
});

describe("سطر الجرد: بالنظام، العدّ، الفرق", () => {
  it("٣ كراتين على رصيد ٣٦: الفرق صفر", () => {
    const r = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 3, unit: "second" });
    expect(r.countedBase).toBe(36);
    expect(r.diffBase).toBe(0);
    expect(r.text).toContain("بالنظام 36 قطعة");
    expect(r.text).toContain("3 كرتونة = 36 قطعة");
  });

  it("٣ بالوحدة الأساسية على رصيد ٣٦: الفرق −٣٣ (الغلط القديم)", () => {
    const r = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 3, unit: "base" });
    expect(r.countedBase).toBe(3);
    expect(r.diffBase).toBe(-33);
  });

  it("بيع حصل أثناء الجرد: الفرق بيتحسب على الرصيد الحالي، والحركة بتتقال", () => {
    // بدأ الجرد على ٣٦، اتباع ٦ فأصبح ٣٠، وعدّ ٣ كراتين (٣٦)
    const r = countLine({ ...carton, systemQty: 30, baseQty: 36, typed: 3, unit: "second" });
    expect(r.movedDuringCount).toBe(true);
    expect(r.diffBase).toBe(6);
    expect(r.text).toContain("فيه حركة");
  });
});

describe("اللي فشل في الاعتماد بيفضل على الشاشة", () => {
  it("بيفضل الصنف اللي ما اتسجلش بس", () => {
    expect(keptOnly({ p1: 95, p2: 90, p3: 7 }, ["p2", "p3"])).toEqual({ p2: 90, p3: 7 });
  });

  it("مفيش فشل = مفيش كميات فاضلة", () => {
    expect(keptOnly({ p1: 95 }, [])).toEqual({});
  });
});

describe("فرق الجرد بالفلوس", () => {
  it("٦ قطع زيادة بسعر شراء ١٠ = ٦٠ ج.م", () => {
    const r = countLine({ ...carton, systemQty: 30, baseQty: 30, typed: 3, unit: "second", costPrice: 10 });
    expect(r.diffBase).toBe(6);
    expect(r.diffValue).toBe(60);
  });

  it("فرق ناقص = قيمة سالبة (نقص في قيمة المخزون)", () => {
    const r = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 2, unit: "second", costPrice: 10 });
    expect(r.diffBase).toBe(-12);
    expect(r.diffValue).toBe(-120);
  });

  it("صنف من غير سعر شراء: القيمة مش معروفة، مش صفر", () => {
    const r = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 2, unit: "second", costPrice: 0 });
    expect(r.diffValue).toBeNull();
  });

  it("الإجمالي بيجمع الفروق ويعدّ اللي من غير سعر", () => {
    const a = countLine({ ...carton, systemQty: 30, baseQty: 30, typed: 3, unit: "second", costPrice: 10 });
    const b = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 2, unit: "second", costPrice: 10 });
    const c = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 2, unit: "second", costPrice: 0 });
    const same = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 3, unit: "second", costPrice: 10 });
    const v = stocktakeValue([
      { name: "أ", result: a },
      { name: "ب", result: b },
      { name: "ج", result: c },
      { name: "د", result: same },
    ]);
    expect(v.total).toBe(-60);
    expect(v.priced).toBe(2);
    expect(v.unpriced).toBe(1);
  });
});

describe("ملخص ما قبل الاعتماد", () => {
  it("بيسرد الأصناف اللي هتتغير بس، بالفرق والوحدة", () => {
    const same = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 3, unit: "second" });
    const changed = countLine({ ...carton, systemQty: 36, baseQty: 36, typed: 2, unit: "second" });
    const s = stocktakeSummary([
      { name: "استربس اطياب", result: same },
      { name: "صنف تاني", result: changed },
    ]);
    expect(s).toContain("1 صنف");
    expect(s).toContain("صنف تاني");
    expect(s).not.toContain("استربس اطياب");
  });
});
