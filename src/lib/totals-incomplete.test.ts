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
    // فيه بلوكين في الشاشة فيهم «إجمالي حساب العملاء»: بلوك أرقام السيرفر (فوق) وبلوك أرقام
    // الجهاز (تحت). اللي بيتحرس بـ noBalanceFigure هو بلوك الجهاز، فبنقصد آخر ظهور.
    const start = SRC.lastIndexOf('إجمالي حساب العملاء');
    const end = SRC.indexOf("showDisagreements", start);
    // وبلوك السيرفر بيقول عن نفسه إنه من السيرفر ومش إجمالي مستندات الموبايل، عشان ما يتلبّسش
    // على حد برقم تاني لنفس الحساب.
    expect(SRC).toContain("ملخص أرصدة من السيرفر");
    expect(SRC).toContain("الأرقام دي محسوبة على السيرفر من كل المستندات");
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
