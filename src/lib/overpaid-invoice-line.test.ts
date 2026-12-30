import { describe, expect, it } from "vitest";
import { overpaidShownFor, paidShownFor, remainingShownFor } from "./paid-shown";

/**
 * **المدفوع + الباقي − الزيادة = الإجمالي** (٣٠ ديسمبر ٢٠٢٦، ١٫٩٫٤٧٩: «دفع ١٬٣٠٠ على فاتورة
 * ١٬١٦٤ → الشاشة المدفوع ١٬٣٠٠ والباقي ٠»، والـ١٣٦ مش ظاهرة في أي سطر).
 */
describe("الزيادة المدفوعة على الفاتورة", () => {
  const total = 1164;
  const effect = -136; // دفع 1300

  it("المدفوع = 1300 والباقي = 0 والزيادة = 136، والمجموع بيقفل على الإجمالي", () => {
    const paid = paidShownFor({ isReturn: false, total, effect, fallbackPaid: 1300 });
    const remaining = remainingShownFor({ isReturn: false, effect, total, paid });
    const over = overpaidShownFor({ isReturn: false, effect });
    expect(paid).toBe(1300);
    expect(remaining).toBe(0);
    expect(over).toBe(136);
    expect(paid + remaining - over).toBe(total);
  });

  it("فاتورة مدفوعة بالظبط: مفيش سطر زيادة", () => {
    expect(overpaidShownFor({ isReturn: false, effect: 0 })).toBe(0);
  });

  it("فاتورة عليها باقي: مفيش زيادة", () => {
    expect(overpaidShownFor({ isReturn: false, effect: 500 })).toBe(0);
  });

  it("المرتجع مالهوش زيادة حتى لو أثره سالب", () => {
    expect(overpaidShownFor({ isReturn: true, effect: -136 })).toBe(0);
  });

  it("من غير حساب حيّ (effect مش معروف) ما بنخترعش زيادة", () => {
    expect(overpaidShownFor({ isReturn: false, effect: null })).toBe(0);
  });
});
