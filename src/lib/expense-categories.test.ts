import { describe, expect, it } from "vitest";
import { expenseCategories } from "./expense-categories";

/** A child should pick the category, not spell it. The list comes from what the shop already uses. */
describe("the expense categories offered", () => {
  it("always offers «عام» first, even with no expenses at all", () => {
    expect(expenseCategories([])).toEqual(["عام"]);
  });

  it("puts the most used category right after «عام»", () => {
    const list = expenseCategories([
      { category: "مواصلات" },
      { category: "بضاعة" },
      { category: "بضاعة" },
      { category: "بضاعة" },
      { category: "مواصلات" },
    ]);
    expect(list).toEqual(["عام", "بضاعة", "مواصلات"]);
  });

  it("does not repeat a category, and ignores blanks and spaces", () => {
    const list = expenseCategories([{ category: "بضاعة" }, { category: " بضاعة " }, { category: "  " }, { category: null }]);
    expect(list).toEqual(["عام", "بضاعة"]);
  });

  it("keeps «عام» once even when expenses use it", () => {
    expect(expenseCategories([{ category: "عام" }, { category: "عام" }])).toEqual(["عام"]);
  });
});
