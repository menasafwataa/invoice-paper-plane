import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A saved invoice whose lines never reached the device used to open as a complete bill with no
 * items and no warning. The screen now says so — but it said it twice, in two identical boxes, on
 * the build where the notice first appeared (٢٠ ديسمبر ٢٠٢٦). One condition, one box.
 */
const SCREEN = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/invoice.$id.tsx"), "utf8");
const NOTICE = "بنود الفاتورة دي مش محفوظة على الجهاز";

describe("the missing-lines notice", () => {
  it("is said once, not twice", () => {
    expect(SCREEN.split(NOTICE).length - 1).toBe(1);
  });

  it("only shows when the lines are actually missing", () => {
    // الشرط زاد `!linesStillReading` بعد كده (١٩ ديسمبر): البنود اللي لسه بتتقرا مش «مش محفوظة»،
    // فالبانر بيستنى بدل ما يقول خبر مش صح. نفس المعنى، والسطر اللي في الشاشة هو اللي بيتأكد.
    expect(SCREEN).toMatch(/\{linesMissing && !linesStillReading && \(/);
  });
});
