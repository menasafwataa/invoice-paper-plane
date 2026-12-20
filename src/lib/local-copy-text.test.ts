import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس نصوص الوضع المحلي + زرار التعديل (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا: «زرار تعديل مش موجود في شاشة الفاتورة المحفوظة» · «سطر قديم لسه ظاهر: وبتتبعت لوحدها» ·
 * «راجع كل النصوص المشابهة اللي لسه بتتكلم عن إرسال أو مزامنة».
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("شاشة الفاتورة المحفوظة", () => {
  const src = read("src/routes/_authenticated/invoice.$id.tsx");

  it("«تعديل» زرار في الشريط السفلي، مش مخبّي فوق", () => {
    const bar = src.slice(src.indexOf("fixed inset-x-0 bottom-0"));
    expect(bar).toContain("<Pencil />");
    expect(bar).toContain('t("تعديل")');
    // ونفس المسار اللي بيفتح الفاتورة كأنها جديدة بكل حقولها.
    expect(bar).toContain('search: { type: kindOf(invoice.invoice_type), edit: invoice.id }');
  });

  it("مفيش وعد بإرسال في نص الفاتورة المحفوظة", () => {
    expect(stripComments(src)).not.toContain("وبتتبعت لوحدها. رقمها نهائي");
    expect(src).toContain("الفاتورة محفوظة على الجهاز. رقمها نهائي");
    // سطر الخطأ (اللي بيتكلم عن محاولة إرسال) مش بيتعرض في الوضع المحلي.
    expect(src).toContain("localInvoice?.lastError && !isLocalOnly()");
  });
});

describe("رسائل الحفظ ما بتوعدش بإرسال في الوضع المحلي", () => {
  it("الفاتورة الجديدة", () => {
    const src = read("src/routes/_authenticated/new-invoice.tsx");
    expect(src).toContain('isLocalOnly() ? t("اتحفظت على الجهاز") : t("اتحفظت على الجهاز وبتتبعت لوحدها")');
    expect(src).toContain('isLocalOnly() ? t("التعديل اتحفظ على الجهاز")');
    expect(src).toContain('isLocalOnly() ? t("الفاتورة محفوظة على الجهاز")');
  });

  it("السندات", () => {
    const src = read("src/routes/_authenticated/payments.tsx");
    expect(src).toContain('isLocalOnly()');
    expect(src).toContain('t("محفوظ على الموايل")'.replace("الموايل", "الموبايل"));
  });
});
