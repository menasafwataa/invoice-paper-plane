import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPORTS = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/reports.tsx"), "utf8");

/**
 * «مدفوعات للموردين» رقم واحد في التقرير كله (٢٠ ديسمبر ٢٠٢٦).
 *
 * كان في رقمين لنفس السطر: الكارت على الشاشة بياخد الإجمالي اللي خرج (`supplierMoney.paid` = ٤٥٠)،
 * والإكسل والواتساب بياخدوا الصافي (`r.supplierPaid` = ٣٠٠). مينا قرر: **الصافي**، واللافتة تحت
 * الكارت تشرح إن جزء رجع من مرتجع شراء. المصدر الوحيد بقى `r.supplierPaid`.
 *
 * جانب العملاء أصلاً صح: `r.cashIn -= refundCash` وكارت «رد كاش لعميل» بيقول «مخصومة من المحصّل».
 */
describe("مدفوعات للموردين — رقم واحد", () => {
  it("الكارت على الشاشة بياخد الصافي", () => {
    const line = REPORTS.split("\n").find((l) => l.includes("MetricCard") && l.includes('t("مدفوعات للموردين")'));
    expect(line).toBeTruthy();
    expect(line).toContain("value={r.supplierPaid}");
    expect(line).not.toContain("supplierMoney.paid");
  });

  it("النص والواتساب بياخدوا نفس الرقم", () => {
    expect(REPORTS).not.toContain("supplierMoney.paid");
    const textLines = REPORTS.split("\n").filter((l) => l.includes('t("مدفوعات للموردين")') && l.includes("moneyWithCurrency"));
    expect(textLines.length).toBeGreaterThan(0);
    for (const line of textLines) expect(line).toContain("r.supplierPaid");
  });

  it("اللافتة بتشرح المرتجع بدل ما تغيّر الرقم", () => {
    expect(REPORTS).toContain("رجعت من مرتجع شراء");
  });
});
