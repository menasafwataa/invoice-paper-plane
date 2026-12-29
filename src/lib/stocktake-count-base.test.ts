import { describe, expect, it } from "vitest";
import { countBase } from "./stocktake";

/**
 * **الجرد بيتقاس على رقم الشاشة، مش على المخزّن** (٢٩ ديسمبر ٢٠٢٦).
 *
 * مثال من بيانات مينا: وراك اطياب ٨٠٠ جم مخزّن **٢٩** والشاشة **٨١** (٥٢ حركة مستندات داخلة بعد
 * الجرد). مندوب عدّ **٧٤**. شاشة الحركة بتحسب الافتتاحي = الحالي − مجموع الحركات (سطر السجل + المستندات):
 * · `before` = المخزّن (٢٩): سطر السجل +٤٥، والمستندات +٥٢ ⇒ الافتتاحي = ٧٤ − (٤٥ + ٥٢) = **‎-٢٣**.
 * · `before` = الشاشة (٨١): سطر السجل ‎-٧، والمستندات +٥٢ ⇒ الافتتاحي = ٧٤ − (‎-٧ + ٥٢) = **٢٩** ✓.
 */
describe("أساس الجرد", () => {
  /** نفس معادلة شاشة الحركة: `opening + مجموع الحركات = الرصيد الحالي`. */
  const openingFor = (base: number, counted: number, documents: number) => {
    const logDelta = counted - base;
    return Math.round(counted - (logDelta + documents));
  };

  it("رقم الشاشة بيكسب المخزّن — الافتتاحي بيرجع صح", () => {
    const base = countBase({ shown: 81, stored: 29 });
    expect(base).toBe(81);
    expect(openingFor(base, 74, 52)).toBe(29);
  });

  it("الأساس المخزّن هو اللي بيكسر السلسلة — الرقم اللي شافه المراجع", () => {
    expect(openingFor(countBase({ shown: null, stored: 29 }), 74, 52)).toBe(-23);
  });

  it("مسودة الجرد المستعادة بتكسب الاتنين", () => {
    expect(countBase({ drafted: 80, shown: 81, stored: 29 })).toBe(80);
  });

  it("لو مفيش رقم شاشة بيرجع المخزّن، والقيم الغلط بتتخطى", () => {
    expect(countBase({ shown: null, stored: 29 })).toBe(29);
    expect(countBase({ shown: Number.NaN, stored: 29 })).toBe(29);
    expect(countBase({ stored: 0 })).toBe(0);
    expect(countBase({ shown: 12.5, stored: 0 })).toBe(12.5);
  });
});
