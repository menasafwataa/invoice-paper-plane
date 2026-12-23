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

  it("والأرقام الحقيقية في الفرع المفتوح بس", () => {
    const gate = SRC.indexOf("{!isPurchaseReport && profitUnlocked && (");
    expect(gate, "مفيش شرط على كروت الأرباح").toBeGreaterThan(-1);
    const openBlock = SRC.slice(gate);
    // الرقم بيترسم بمكوّن الفلوس من `top` — وده اللي ممنوع يبان قبل التفعيل.
    expect(openBlock).toContain("ProfitMoney");
    expect(openBlock).toContain("top.item");
  });

  it("وفي حالة القفل الكارتين موجودين ومقفولين، والدوس بيودّي على التفعيل", () => {
    const gate = SRC.indexOf("{!isPurchaseReport && profitUnlocked && (");
    const lockedAt = SRC.indexOf("{!isPurchaseReport && !profitUnlocked && (");
    expect(lockedAt, "مفيش حالة مقفولة").toBeGreaterThan(-1);
    // **البلوك المقفول مش لازم يكون قبل المفتوح** (٢٣ ديسمبر ٢٠٢٦): الاختبار كان بيقطع من
    // `lockedAt` لحد `gate`، والاتنين اتعكسوا في الشاشة فبقى القطع فاضي — والاختبار يقول «الكروت
    // مش موجودة» وهي موجودة. القطع بقى بين حالة القفل واللي بعدها.
    const lockEnd = SRC.indexOf("{isPurchaseReport ? (", lockedAt);
    expect(lockEnd, "مفيش نهاية لحالة القفل").toBeGreaterThan(lockedAt);
    const lockedBlock = SRC.slice(lockedAt, lockEnd);
    // قاعدة مينا (١٧ ديسمبر): مفيش ميزة مدفوعة مخفية. الكارتين بيظهروا بأسمائهم، وعليهم قفل،
    // والدوس بيودّي على شاشة التفعيل — مش رسالة وخلاص.
    // البرنامج كله بيقول «صنف» مش «منتج» (٢٣ ديسمبر ٢٠٢٦): الكارت اتسمّى «الصنف الأكثر ربحاً»
    // زي شاشة الأصناف وزي الكارت المفتوح. الاختبار كان لسه بيدوّر على الاسم القديم.
    expect(lockedBlock).toContain('t("الصنف الأكثر ربحاً")');
    expect(lockedBlock).toContain('t("الفاتورة الأكثر ربحاً")');
    expect(lockedBlock).toContain("تتفتح بالتفعيل");
    expect(lockedBlock).toContain('to="/settings"');
  });

  it("ومفيش أي رقم ربح في الحالة المقفولة", () => {
    const gate = SRC.indexOf("{!isPurchaseReport && profitUnlocked && (");
    const lockedAt = SRC.indexOf("{!isPurchaseReport && !profitUnlocked && (");
    const lockEnd = SRC.indexOf("{isPurchaseReport ? (", lockedAt);
    const lockedBlock = SRC.slice(lockedAt, lockEnd);
    // الاسم مسموح، الرقم ممنوع: مفيش مكوّن فلوس ولا قيمة من `top` جوه الحالة المقفولة.
    expect(lockedBlock).not.toContain("ProfitMoney");
    expect(lockedBlock).not.toContain("top.item");
    expect(lockedBlock).not.toContain("top.invoice");
  });
});
