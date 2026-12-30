import { describe, expect, it } from "vitest";
import { countLine, stocktakeSummary, stocktakeValue, stocktakeZeroes, type SummaryLine } from "./stocktake";

/**
 * **الملخص قبل الاعتماد لازم يقول اللي هيحصل فعلًا** (٣٠ ديسمبر ٢٠٢٦).
 *
 * العيب: الملخص كان بيعدّ الأصناف اللي هتتغير وبس. الصنف اللي اتعمل عليه جرد بصفر — يعني هيخرج
 * من المخزن بقيمته — كان بيمرّ كسطر «−N» وسط الفروق، والشاشة ما كانتش بتقول كام صنف هيبقى صفر
 * ولا بقيمة كام. وكان بياخد أساس مسودّ (`bases[id]`) بينما الاعتماد بيكتب `Number(p.qty)`،
 * فسطر «فيه حركة على الصنف أثناء الجرد» كان بيتقال غلط.
 */

const line = (
  name: string,
  systemQty: number,
  typed: number,
  opts: { cost?: number | null; baseQty?: number } = {},
): SummaryLine => ({
  name,
  result: countLine({
    baseUnit: "قطعة",
    systemQty,
    // `null` معناها «من غير سعر شراء» — والـ`??` كانت بتحوّلها ١٠ فالتست كان بيختبر عكس اللي بيقول.
    costPrice: opts.cost === undefined ? 10 : (opts.cost ?? 0),
    baseQty: opts.baseQty,
    typed,
    unit: "base",
  }),
});

describe("stocktakeZeroes", () => {
  it("بيعدّ الصنف اللي كان له رصيد واتعدّ صفر، وبقيمته", () => {
    const lines = [line("صنف ١٠ قطع", 10, 0)];
    expect(stocktakeZeroes(lines)).toEqual({ count: 1, value: -100, unpriced: 0 });
  });

  it("الصنف اللي كان صفر واتعدّ صفر مش داخل — مفيش حاجة هتتغير", () => {
    const lines = [line("صنف صفر", 0, 0)];
    expect(stocktakeZeroes(lines)).toEqual({ count: 0, value: 0, unpriced: 0 });
  });

  it("الصنف اللي من غير سعر شراء بيتعدّ في العدّ ومش في الفلوس", () => {
    const lines = [line("صنف بلا سعر", 4, 0, { cost: null })];
    expect(stocktakeZeroes(lines)).toEqual({ count: 1, value: 0, unpriced: 1 });
  });

  it("الصنف اللي لسه فيه رصيد مش داخل", () => {
    const lines = [line("صنف باقي", 5, 3)];
    expect(stocktakeZeroes(lines).count).toBe(0);
  });
});

describe("الملخص = اللي الاعتماد بيكتبه", () => {
  it("الفرق بيتحسب من الرصيد المخزّن، مش من الأساس المسودّ", () => {
    // الاعتماد بيكتب base = Number(p.qty) = 10، والعدّ 12 ⇒ الفرق +2 مهما كان الأساس المسودّ 8.
    const counted = line("صنف اتعمل عليه حركة", 10, 12, { baseQty: 8 });
    expect(counted.result.diffBase).toBe(2);
    expect(counted.result.diffValue).toBe(20);
    // والأساس المسودّ بيظهر في السطر كحركة أثناء الجرد، مش كرقم
    expect(counted.result.movedDuringCount).toBe(true);
  });

  it("الصنف اللي ما اتعدّش مش في الملخص — والاعتماد مش بيكتبه", () => {
    // في الشاشة: lines بتتكوّن من `products.filter(p => counts[p.id] !== undefined)`،
    // و`changes` بنفس الشرط. فالصنف الغائب مش في الاتنين.
    const lines = [line("صنف اتعدّ", 4, 6), line("صنف اتعدّ صفر", 3, 0)];
    expect(stocktakeSummary(lines)).toContain("2 صنف هيتغير");
    expect(stocktakeValue(lines)).toEqual({ total: 20 - 30, priced: 2, unpriced: 0 });
    expect(stocktakeZeroes(lines).count).toBe(1);
  });

  it("العدّ الجزئي بوحدة تانية بيتحوّل قبل المقارنة", () => {
    const second: SummaryLine = {
      name: "صنف بالكرتونة",
      result: countLine({
        baseUnit: "قطعة",
        secondName: "كرتونة",
        factor: 12,
        systemQty: 36,
        costPrice: 5,
        typed: 3,
        unit: "second",
      }),
    };
    // ٣ كراتين = ٣٦ قطعة ⇒ مطابق
    expect(second.result.diffBase).toBe(0);
    expect(stocktakeZeroes([second]).count).toBe(0);
  });
});
