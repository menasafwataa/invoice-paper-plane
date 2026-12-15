import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * إجماليات شاشة العملاء والموردين (جمهور العملاء، جمهور الموردين، الصافي) لازم تختفي كلها
 * مع بعض لما القوائم ناقصة. لو واحد منها فضل يعرض رقم، الشاشة بتقول رقم ناقص في سطر
 * وسطر تحته بيقول «غير متاح» — وده أسوأ عيب في البرنامج: رقمين لنفس الحساب.
 *
 * الاختبار ده بيحرس النوع كله مش السطر الواحد: أي <Money> جوه بلوك الإجماليات لازم يكون
 * متلفّف في شرط noBalanceFigure.
 */
const SRC = readFileSync("src/routes/_authenticated/parties.tsx", "utf8");

describe("إجماليات الشاشة مع قوائم ناقصة", () => {
  it("كل سطور الإجماليات بتتحرس بـ noBalanceFigure", () => {
    const start = SRC.indexOf('إجمالي حساب العملاء');
    const end = SRC.indexOf("showDisagreements", start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = SRC.slice(start, end);
    const money = block.match(/<Money[^>]*\/>/g) ?? [];
    expect(money.length).toBeGreaterThanOrEqual(3);
    for (const m of money) {
      expect(block).toContain(`noBalanceFigure ? t("غير متاح") : ${m}`);
    }
  });
});
