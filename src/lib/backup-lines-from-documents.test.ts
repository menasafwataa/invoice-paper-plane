import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **النسخة الاحتياطية تقرا الفواتير والبنود من نفس مصدر الشاشة** (٢٧ ديسمبر ٢٠٢٦، الوالد).
 *
 * ميرور `invoice_items` على الجهاز واقف من ٢٢ ديسمبر (٥١٠ سطر لـ١٠٬٨١٨ فاتورة)، والبنود الحقيقية
 * جوّه مستندات `invoice:<id>`. `readAll("invoices")` = `invoicesForScreen` اللي بيدمج المستندات
 * والمستند بيكسب، فالمصدرين لازم يقراوا منه — مش من الميرور.
 */
const body = () => stripComments(readFileSync(resolve(process.cwd(), "src/lib/backup.ts"), "utf8"));

describe("النسخة الاحتياطية والبنود", () => {
  it("جدول الفواتير بياخد من readAll(\"invoices\")", () => {
    const src = body();
    expect(src).toContain('readAll("invoices")');
    expect(src).toMatch(/if \(table === "invoices"\)[\s\S]{0,400}readAll\("invoices"\)/);
  });

  it("جدول البنود بيتجمّع من بنود الفواتير نفسها", () => {
    const src = body();
    expect(src).toMatch(/if \(table === "invoice_items"\)[\s\S]{0,1200}fromInvoices\.flatMap/);
    expect(src).toContain("invoice_id:");
  });

  it("«كاملة» مش بتتقال غير لما التغطية ١٠٠٪", () => {
    const src = body();
    expect(src).toContain("lines.coverage >= 1");
  });
});
