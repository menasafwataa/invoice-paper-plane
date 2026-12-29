import { describe, expect, it } from "vitest";
import { baseToTyped, countLine, typedToBase } from "./stocktake";

/**
 * **الرقم يرجع زي ما دخل بالظبط** (قرار مينا، ٢٩ ديسمبر ٢٠٢٦).
 *
 * التحويل كان بيتقرّب لـ٣ خانات في الاتجاهين: صنف معامله ١٢ والنظام شايف ١ قطعة كان بيتعرض ٠٫٠٨٣
 * كرتونة، ويرجع ٠٫٩٩٦ — الرقم بيتغيّر وهو راجع. دلوقتي الضرب والقسمة بالظبط، والتقريب للعرض بس.
 */
const FACTORS = [12, 24, 6, 3.5];

describe("الجرد بالوحدات: round-trip", () => {
  for (const f of FACTORS) {
    it(`معامل ${f}: كل رقم من ١ لـ٥٠ يرجع نفسه`, () => {
      const wrong: string[] = [];
      for (let n = 1; n <= 50; n += 1) {
        const typed = baseToTyped(n, "second", f);
        const back = typedToBase(typed, "second", f);
        if (back !== n) wrong.push(`${n} → ${typed} → ${back}`);
      }
      expect(wrong).toEqual([]);
    });
  }

  it("الكتابة بالكرتونة بتتحوّل للوحدة الأساسية بالضبط", () => {
    expect(typedToBase(3, "second", 12)).toBe(36);
    expect(typedToBase(1.5, "second", 3.5)).toBe(5.25);
    expect(typedToBase(2, "base", 12)).toBe(2);
  });

  it("الخانة الفاضية = رقم النظام بالظبط (مفيش عدّ = مفيش تغيير)", () => {
    // الشاشة ما بتسجّلش عدّ غير لما المستخدم يكتب؛ الاختبار على الحساب نفسه:
    const line = countLine({ baseUnit: "قطعة", secondName: "كرتونة", factor: 12, systemQty: 7, typed: baseToTyped(7, "second", 12), unit: "second" });
    expect(line.countedBase).toBe(7);
    expect(line.diffBase).toBe(0);
  });
});
