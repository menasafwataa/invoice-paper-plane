import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const REPORTS = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/reports.tsx"), "utf8");

/**
 * «عدد مستندات الشراء» عدد، مش مبلغ (٢٠ ديسمبر ٢٠٢٦).
 *
 * الكارت كان بياخد `currency` زي كروت الفلوس، فالشاشة كانت بتقول «٢ ج.م» بدل «٢». الإكسل والنص
 * كانوا صح (`String(purchaseCount)`)، فالعيب كان في كارت الشاشة بس. الحارس ده بيثبّت إن الكارت
 * ما ياخدش عملة، وإن كروت الفلوس الحقيقية تفضل ماخداها.
 */
describe("عدد مستندات الشراء — عدد مش فلوس", () => {
  it("كارت العدد مابياخدش عملة", () => {
    const line = REPORTS.split("\n").find((l) => l.includes('label={t("عدد مستندات الشراء")}') && l.includes("MetricCard"));
    expect(line, "كارت عدد مستندات الشراء مش موجود").toBeTruthy();
    expect(line).toContain("count");
    expect(line).toContain("value={purchaseCount}");
  });

  it("كروت الفلوس في نفس التقرير لسه ماخداة عملة", () => {
    const money = REPORTS.split("\n").filter((l) => l.includes("MetricCard") && (l.includes("مرتجع الشراء") || l.includes("مدفوعات للموردين")));
    expect(money.length).toBeGreaterThan(0);
    for (const line of money) expect(line).toContain("currency=");
  });

  it("التصدير النصي بيكتب العدد من غير عملة", () => {
    expect(REPORTS).toContain('[t("عدد مستندات الشراء"), String(purchaseCount)]');
  });
});
