import { describe, expect, it } from "vitest";
import { negativeStockNote, openingNote } from "./movement-notes";

/**
 * شرح الرصيد الافتتاحي السالب والرصيد بالسالب (مين، ١٧ ديسمبر ٢٠٢٦).
 *
 * الحارس أثبت إن السلسلة بتتوازن دايماً — بس الحركة اللي مش مسجلة بتتخبّى في «رصيد افتتاحي −٦»،
 * والمستخدم بيشوف رقم غريب من غير تفسير. السطور دي بتفسّر وتقول يعمل إيه، من غير أي تغيير في الحساب.
 */
describe("شرح الرصيد الافتتاحي", () => {
  it("افتتاحي سالب: بيقول فيه حركة قبل أول سطر، ويطمّن إنه مش خطأ عرض", () => {
    const n = openingNote(-6, "قطعة");
    expect(n).toContain("فيه حركة على الصنف قبل أول سطر مسجل");
    expect(n).toContain("−6 قطعة");
    expect(n).toContain("مش خطأ في العرض");
  });

  it("افتتاحي صفر أو موجب: مفيش سطر", () => {
    expect(openingNote(0, "قطعة")).toBeNull();
    expect(openingNote(10, "قطعة")).toBeNull();
  });
});

describe("الرصيد بالسالب", () => {
  it("بيقول إنه اتباع أكتر من الموجود ويطلب مراجعة الفواتير", () => {
    const n = negativeStockNote(-5, "قطعة");
    expect(n).toContain("الرصيد بالسالب");
    expect(n).toContain("−5 قطعة");
    expect(n).toContain("راجع الفواتير");
  });

  it("رصيد صفر أو موجب: مفيش سطر", () => {
    expect(negativeStockNote(0, "قطعة")).toBeNull();
    expect(negativeStockNote(7, "قطعة")).toBeNull();
  });
});
