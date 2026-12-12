import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * الأرباح لكل صنف ولكل عميل ميزة مدفوعة. شاشة الأرباح مقفولة، وكانت التقارير بتعرض نفس الأرقام
 * مجانًا على كروت «المنتج الأكثر ربحاً» و«الفاتورة الأكثر ربحاً» — يعني اللي بيدفع ٥٠ جنيه بيدفع
 * على حاجة موجودة ببلاش في الشاشة اللي جنبها.
 *
 * القاعدة اللي مينا قالها: تتقفل ومتختفيش. الكروت تفضل في مكانها بحالتها المقفولة.
 */
const SRC = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/reports.tsx"), "utf8");

describe("كروت الأرباح في التقارير مقفولة على النسخة المدفوعة", () => {
  it("الشاشة بتسأل على الميزة المدفوعة", () => {
    expect(SRC).toContain('featureUnlocked("advancedReports")');
  });

  it("الكروت بتظهر في الفرع المفتوح بس", () => {
    const gate = SRC.indexOf("{!isPurchaseReport && profitUnlocked && (");
    expect(gate, "مفيش شرط على كروت الأرباح").toBeGreaterThan(-1);
    const firstProfitCard = SRC.indexOf('t("المنتج الأكثر ربحاً")');
    expect(firstProfitCard).toBeGreaterThan(gate);
  });

  it("وفي حالة القفل الكارت موجود مش مخفي، وبيوصّل لصفحة الأرباح", () => {
    const gate = SRC.indexOf("{!isPurchaseReport && profitUnlocked && (");
    const lockedAt = SRC.indexOf("{!isPurchaseReport && !profitUnlocked && (");
    expect(lockedAt, "مفيش حالة مقفولة").toBeGreaterThan(-1);
    const lockedBlock = SRC.slice(lockedAt, gate);
    expect(lockedBlock).toContain('to="/profits"');
    expect(lockedBlock).toContain("النسخة المدفوعة");
  });

  it("مفيش أرقام أرباح بتتحسب وتتعرض بره الفرع المفتوح", () => {
    // كل ظهور لاسم الكارت لازم يكون بعد الشرط، ومفيش كارت تاني قبل الشرط.
    const gate = SRC.indexOf("{!isPurchaseReport && profitUnlocked && (");
    const before = SRC.slice(0, gate);
    expect(before).not.toContain('t("المنتج الأكثر ربحاً")');
    expect(before).not.toContain('t("الفاتورة الأكثر ربحاً")');
  });
});
