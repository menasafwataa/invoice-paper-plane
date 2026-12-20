import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { reconcileTaxLine } from "./invoice-tax-line";
import { returnTaxShare } from "./tax";
import { stripComments } from "@/test/strip-comments";

/**
 * **ضريبة الأصل بترجع للعميل على المرتجع** (١٩ ديسمبر ٢٠٢٦).
 *
 * العيب: شاشة المرتجع كانت بتنسخ سطر ضريبة الأصل بمبلغه الكامل، وفيه `useEffect` بيشيل أي سطر ضريبة
 * لما `fixedTax` فاضي (وهو فاضي على أي مستند جديد). و`b00f4f8` ضاف `returnTaxShare` في effect تاني
 * — والاتنين بيشتغلوا بعد أول رسم بالترتيب، **فالتاني كان بيمسح اللي الأول أضافه**. النتيجة: مرتجع
 * على فاتورة ٣٣٧٫٨١ (فرعي ٣٠٠ + ضريبة ٣٧٫٨١) بيرجّع ٣٠٠، و٣٧٫٨١ تضيع من حق العميل.
 */
const SOURCE_LINES = [{ name: "ضريبة 14%", amount: 37.81 }];
const taxLine = (lines: Array<{ name: string; amount: number }>) => lines.find((l) => l.name.startsWith("ضريبة"));

describe("سطر الضريبة على شاشة المرتجع", () => {
  it("مرتجع كامل على ٣٠٠ + ضريبة ٣٧٫٨١: بيرجّع ٣٣٧٫٨١ (الضريبة كاملة)", () => {
    const share = returnTaxShare({ lines: SOURCE_LINES, subtotal: 300, origSubtotal: 300 });
    expect(share?.amount).toBe(37.81);
    const after = reconcileTaxLine([{ name: "ضريبة 14%", amount: 37.81 }], { isReturn: true, returnTax: share });
    expect(taxLine(after)?.amount).toBe(37.81);
  });

  it("مرتجع جزئي: نصيبه بالظبط، والسطر القديم الكامل بيتشال", () => {
    const share = returnTaxShare({ lines: SOURCE_LINES, subtotal: 100, origSubtotal: 300 });
    const after = reconcileTaxLine([{ name: "ضريبة 14%", amount: 37.81 }], { isReturn: true, returnTax: share });
    expect(after).toHaveLength(1);
    expect(taxLine(after)?.amount).toBe(share?.amount);
    expect(taxLine(after)?.amount).toBeLessThan(37.81);
  });

  it("٣ مرتجعات وحدة-وحدة: مجموع اللي رجع = ٣٧٫٨١ بالقرش", () => {
    let tax = 0;
    let sub = 0;
    for (let i = 0; i < 3; i++) {
      const share = returnTaxShare({ lines: SOURCE_LINES, subtotal: 100, origSubtotal: 300, alreadyReturnedTax: tax, alreadyReturnedSubtotal: sub });
      const after = reconcileTaxLine([{ name: "ضريبة 14%", amount: 37.81 }], { isReturn: true, returnTax: share });
      tax = Math.round((tax + (taxLine(after)?.amount ?? 0)) * 100) / 100;
      sub += 100;
    }
    expect(tax).toBe(37.81);
  });

  it("المرتجع بيتحكم في سطره: لو النصيب صفر مفيش سطر (مش السطر الكامل)", () => {
    const after = reconcileTaxLine([{ name: "ضريبة 14%", amount: 37.81 }], { isReturn: true, returnTax: null });
    expect(taxLine(after)).toBeUndefined();
  });

  it("تعديل مستند قديم: سطر ضريبته بيفضل بمبلغه", () => {
    const after = reconcileTaxLine([{ name: "ضريبة 14%", amount: 37.81 }], { isReturn: false, fixedTax: { name: "ضريبة 14%", amount: 37.81 } });
    expect(taxLine(after)?.amount).toBe(37.81);
  });

  it("نسخ فاتورة (مستند جديد مش مرتجع): مفيش سطر ضريبة", () => {
    const after = reconcileTaxLine([{ name: "ضريبة 14%", amount: 37.81 }], { isReturn: false, fixedTax: null });
    expect(taxLine(after)).toBeUndefined();
  });
});

describe("الشاشة بتستخدم القرار ده — مش بتقرر لوحدها", () => {
  const SRC = readFileSync("src/routes/_authenticated/new-invoice.tsx", "utf8");

  it("بتستورد reconcileTaxLine وبتناديها", () => {
    expect(SRC).toContain('from "@/lib/invoice-tax-line"');
    expect(SRC).toContain("reconcileTaxLine(");
  });

  it("مفيش effect تاني بيشيل سطر الضريبة بالطريقة القديمة", () => {
    // النمط اللي كان بيمسح نصيب المرتجع: تصفية سطور الضريبة مع رجوع مبني على fixedTax وحده.
    expect(stripComments(SRC)).not.toContain("if (!fixedTax) return rest;");
  });
});
