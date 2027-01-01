import { describe, expect, it } from "vitest";
import { discountKindOf, discountPercentOf, discountValueOf, shownPercent } from "./invoice-discount";

/**
 * خصم الفاتورة: **الخانة اللي المستخدم كتب فيها هي اللي تحكم** (٢٨ ديسمبر ٢٠٢٦).
 *
 * مينا كتب خصم ٧ ج.م في فاتورة 66729 على إجمالي ٦٬٨٨٧، والبرنامج كتب النسبة ٠٫١٪ لوحده، ووقت الحفظ
 * النسبة كسبت ⇒ اتحفظ ٦٫٨٩ والإجمالي ٦٬٨٨٠٫١١ بدل ٦٬٨٨٠.
 */

const round2 = (n: number) => Math.round(n * 100) / 100;

describe("خصم مبلغ مكتوب بالإيد", () => {
  it("٧ ج.م على ٦٬٨٨٧ ⇒ الخصم المحفوظ ٧٫٠٠ والإجمالي ٦٬٨٨٠٫٠٠", () => {
    const subtotal = 6887;
    const value = discountValueOf({ mode: "amount", amount: 7, percent: 0.1, subtotal });
    expect(value).toBe(7);
    expect(round2(subtotal - value)).toBe(6880);
    expect(discountKindOf("amount")).toBe("amount");
    expect(discountPercentOf("amount", 0.1)).toBe(0);
  });

  it("النسبة اللي على الشاشة عرض بس — ما بتشاركش في الحساب", () => {
    const shown = shownPercent({ mode: "amount", amount: 7, percent: 0.1, subtotal: 6887 });
    expect(shown).toBe(0.1);
    expect(discountValueOf({ mode: "amount", amount: 7, percent: 0.1, subtotal: 6887 })).toBe(7);
  });

  it("مسح الخانة ⇒ الخصم صفر", () => {
    expect(discountValueOf({ mode: "amount", amount: 0, percent: 0, subtotal: 6887 })).toBe(0);
  });

  it("مبلغ أكبر من الإجمالي بيتحدّد بالإجمالي", () => {
    expect(discountValueOf({ mode: "amount", amount: 9000, percent: 0, subtotal: 6887 })).toBe(6887);
  });
});

describe("خصم نسبة مكتوبة بالإيد", () => {
  it("١٠٪ على ٦٬٨٨٧ ⇒ المبلغ يتحسب من النسبة", () => {
    const value = discountValueOf({ mode: "percent", amount: 7, percent: 10, subtotal: 6887 });
    expect(value).toBe(688.7);
    expect(round2(6887 - value)).toBe(6198.3);
    expect(discountKindOf("percent")).toBe("percent");
    expect(discountPercentOf("percent", 10)).toBe(10);
  });

  it("نسبة أكبر من ١٠٠ بتتحدّد بـ١٠٠", () => {
    expect(discountValueOf({ mode: "percent", amount: 0, percent: 250, subtotal: 1000 })).toBe(1000);
  });

  it("النسبة صفر ⇒ الخصم صفر", () => {
    expect(discountValueOf({ mode: "percent", amount: 50, percent: 0, subtotal: 6887 })).toBe(0);
  });
});

describe("الفاتورة اللي اتخزنت بنسبة غلط", () => {
  it("فاتورة مخزّنة ٠٫١٪ والراجل كتب ٧ ج.م ⇒ اللي بيتحفظ ٧", () => {
    // الفاتورة القديمة (66729) كانت مخزّنة `discount_kind = percent` و`discount_pct = 0.1`.
    // الشاشة بتفتحها على وضع المبلغ أول ما يكتب في خانة المبلغ، والنسبة المخزّنة تفضل عرض.
    const value = discountValueOf({ mode: "amount", amount: 7, percent: 0.1, subtotal: 6887 });
    expect(value).toBe(7);
    expect(discountKindOf("amount")).toBe("amount");
  });
});
