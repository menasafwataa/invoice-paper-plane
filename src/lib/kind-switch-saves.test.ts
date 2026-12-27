import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * **تحويل الفاتورة من آجل لنقدي لازم يتحفظ** (٢٨ ديسمبر ٢٠٢٦، كلام مينا: «بعدل فاتورة من أجل لنقدي
 * وبعدل حفظ. بقفل البرنامج وافتحه ترجع تاني»).
 *
 * `update_invoice` ما بتكتبش `invoice_type` خالص — النوع بيتغيّر بـ`set_invoice_kind` لوحدها. وكانت
 * الكتابة دي بتتقدّم `updated_at` (تريجر `touch_invoice_updated_at` قبل أي تحديث)، وبعدها
 * `update_invoice_v2` بتقارن النسخة اللي الشاشة بعتتها فترفض التعديل نفسه (`StaleEditError`).
 * يعني التحويل يتحسب والتعديل كله يتلغي. الاختبارات دي بتحمي الترتيب:
 *  ١) النسخة القديمة تترفض **قبل** التحويل،
 *  ٢) التعديل يتبني على نسخة التحويل مش نسخة الشاشة القديمة،
 *  ٣) النوع يتأكد بعد الكتابة ويرمي لو ما نزلش.
 */

const src = readFileSync(join(__dirname, "data.ts"), "utf8");

function updateInvoiceBody(): string {
  const start = src.indexOf("export async function updateInvoice(");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n}\n", start);
  return src.slice(start, end);
}

describe("تعديل الفاتورة بيحفظ نوعها الجديد", () => {
  it("قراءة النوع بتجيب النسخة كمان", () => {
    const body = updateInvoiceBody();
    expect(body).toContain('select("invoice_type,total,updated_at")');
  });

  it("النسخة القديمة بتترفض قبل التحويل", () => {
    const body = updateInvoiceBody();
    const staleCheck = body.indexOf("throw new StaleEditError");
    const switchCall = body.indexOf("await setInvoiceKind(");
    expect(staleCheck).toBeGreaterThan(-1);
    expect(switchCall).toBeGreaterThan(-1);
    expect(staleCheck).toBeLessThan(switchCall);
  });

  it("التعديل بيتبني على نسخة التحويل", () => {
    const body = updateInvoiceBody();
    expect(body).toContain("if (after) expected = after;");
    expect(body).toContain("p_expected: expected,");
  });

  it("النوع بيتأكد بعد الكتابة", () => {
    const body = updateInvoiceBody();
    const write = body.indexOf('update_invoice_v2"');
    const verify = body.indexOf("kind switch did not land");
    expect(write).toBeGreaterThan(-1);
    expect(verify).toBeGreaterThan(write);
  });
});
