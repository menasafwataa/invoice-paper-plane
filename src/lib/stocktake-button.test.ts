import { describe, expect, it } from "vitest";
import { stocktakeButtonLabel, stocktakeCommitNoteVisible } from "./stocktake-button";

describe("زرار الجرد", () => {
  it("قبل ما الجرد يبدأ: «بدء جرد المخزون» ومفيش سطر تثبيت", () => {
    expect(stocktakeButtonLabel(false)).toBe("بدء جرد المخزون");
    expect(stocktakeCommitNoteVisible(false)).toBe(false);
  });

  it("في وضع الجرد: «تأكيد الجرد نهائي» والسطر ظاهر", () => {
    expect(stocktakeButtonLabel(true)).toBe("تأكيد الجرد نهائي");
    expect(stocktakeCommitNoteVisible(true)).toBe(true);
  });

  it("النص الافتراضي مش بيقول إن الفرق هيتسجل قبل التثبيت", () => {
    expect(stocktakeButtonLabel(false)).not.toContain("تأكيد");
    expect(stocktakeCommitNoteVisible(false)).toBe(false);
  });
});
