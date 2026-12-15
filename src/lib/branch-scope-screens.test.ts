import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الشاشات اللي بتعرض فلوس أو مخزون من حاجات مربوطة بفرع (فواتير، مدفوعات، مصروفات، مخزون)
 * لازم تقول الفرع اللي الأرقام دي بتاعته. الشاشة اللي بتعرض رقم من غير ما تقول هو لمين بتخلي
 * نفس الرقم يبان مختلف بين شاشتين من غير سبب — وده أسوأ عيب في البرنامج.
 *
 * الشاشات دي بتعرض إجمالي الشركة (مش مفلترة على الفرع)، فالسطر بيقول «كل الفروع» بنفس الصياغة
 * المستخدمة في باقي الشاشات. ما بيغيّرش أي رقم، بيسمّي النطاق بس.
 */
const SCREENS = [
  "src/routes/_authenticated/collections.tsx",
  "src/routes/_authenticated/profit-rank.tsx",
  "src/routes/_authenticated/inventory.tsx",
];

describe("نطاق الفرع على شاشات الفلوس والمخزون", () => {
  for (const path of SCREENS) {
    it(`${path} بيسمّي الفرع`, () => {
      const src = readFileSync(path, "utf8");
      expect(src).toContain("useBranchView");
      expect(src).toContain("<BranchLine");
    });
  }

  it("نفس الاسم بيظهر لما الشاشة مش مفلترة", async () => {
    const { branchScopeText } = await import("./branch-scope");
    const view = {
      filtering: false,
      branchId: "b1",
      branches: [
        { id: "b1", name: "فرع أول" },
        { id: "b2", name: "فرع تاني" },
      ],
      note: null,
      multi: true,
    } as unknown as import("./branch-scope").BranchView;
    expect(branchScopeText(view)).toContain("كل الفروع");
  });
});
