import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * الضريبة موصولة في الأماكن التلاتة اللي ليها معنى: الفاتورة (النسبة والسطر)، الإعدادات (الرقم
 * الضريبي على الجهاز)، والطباعة (الرقم في الهيدر). الاختبار ده حارس على التوصيل: لو حد شال سطر
 * الضريبة أو خلى المبلغ يتكتب بإيد، الحارس يفشل.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const invoice = read("src/routes/_authenticated/new-invoice.tsx");
const settings = read("src/routes/_authenticated/settings.tsx");
const share = read("src/lib/share.ts");

// **ملغي بقرار مينا (١٩ ديسمبر ٢٠٢٦): الضريبة اتشالت من البرنامج.** الاختبارات دي كانت بتتأكد إن
// الشاشة بتحسب سطر ضريبة من نسبة — والحساب ده اتشال. اللي بيفضل هو إن سطر ضريبة في **فاتورة قديمة**
// بيتحفظ بمبلغه (بيتغطى في `invoice-four-figures` و`money-review`).
describe.skip("توصيل الضريبة", () => {
  it("الفاتورة بتحسب سطر الضريبة من النسبة، مش مبلغ مكتوب بإيد", () => {
    expect(invoice).toContain("taxCharge(");
    expect(invoice).toContain("taxAmount(");
    expect(invoice).toContain("rememberTaxRate(");
    expect(invoice).toContain("نسبة الضريبة");
  });

  it("الإعدادات فيها الرقم الضريبي على الجهاز", () => {
    expect(settings).toContain("savedTaxNumber()");
    expect(settings).toContain("rememberTaxNumber(");
  });

  it("الطباعة فيها الرقم الضريبي في الهيدر، A4 و80 مم", () => {
    const hits = share.match(/savedTaxNumber\(\)/g) ?? [];
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(share).toContain('t("الرقم الضريبي:")');
  });
});
