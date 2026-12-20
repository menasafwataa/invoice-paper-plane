import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";

/**
 * «كل حاجة بدون نت» — مطلب مينا من أول يوم. **مفيش بوابة بتمنع عرض رقم**: الأرقام تتحسب من الموبايل
 * وتتعرض دايمًا، والناقص يتقال في سطر تحته. «غير متاح» على شاشة تقارير كاملة كانت بتخلي البرنامج
 * يبان معطّل وهو شغال.
 */
const SCREENS = ["reports", "accounts", "collections", "profits", "balance-audit"];

describe("مفيش شاشة بتمنع الرقم", () => {
  for (const name of SCREENS) {
    it(`${name} ما بترجّعش «غير متاح» مكان الرقم`, () => {
      const src = readFileSync(`src/routes/_authenticated/${name}.tsx`, "utf8");
      // «غير متاح» مسموحة كشرح في سطر، مش كبديل لرقم.
      expect(src).not.toMatch(/value=\{[^}]*\? t\("غير متاح"\)/);
      // `? null :` مسموحة في حالة تفاعل (فتح/قفل)، مش في قيمة رقم.
      expect(src).not.toMatch(/value:[^\n]*\? null :/);
    });
  }

  it("التقارير بتحسب الآجل من الجهاز وبتعرضه", () => {
    const src = readFileSync("src/routes/_authenticated/reports.tsx", "utf8");
    // الرقم بقى بيتعرض صافيًا: `value: Math.abs(owedNow.net)`. الشرط المقصود هو إن القيمة
    // جاية من الحساب اللي على الجهاز، مش شكل التعبير بالحرف.
    expect(src).toMatch(/value:[^\n]*owedNow/);
    expect(src).not.toMatch(/value: owedListsMissing \? null : owedNow/);
  });
});
