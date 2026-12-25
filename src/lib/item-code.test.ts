import { describe, expect, it } from "vitest";
import { nextItemCode } from "./item-code";

describe("nextItemCode", () => {
  it("starts at 1 when no item has a code", () => {
    expect(nextItemCode([{ code: null }, { code: "" }, { code: "abc" }])).toBe("1");
  });
  it("is one more than the highest short numeric code", () => {
    expect(nextItemCode([{ code: "1" }, { code: "9" }, { code: "3" }])).toBe("10");
  });
  it("ignores long barcode numbers and non-numeric codes", () => {
    expect(nextItemCode([{ code: "6221234567890" }, { code: "AB12" }, { code: "4" }])).toBe("5");
  });
  it("tolerates spaces around the code", () => {
    expect(nextItemCode([{ code: " 12 " }])).toBe("13");
  });
});

/**
 * **جهاز نضيف: «صنف جديد» مش بيفتح** (٢٥ ديسمبر ٢٠٢٦). `openNew` بينادي `nextItemCode(products)`
 * قبل `setOpen(true)`؛ و`products` ممكن تكون `undefined` قبل ما الكويري يرجّع، و`for...of` على
 * `undefined` بترمي — فالدوسة ما بتعملش أي حاجة.
 */
describe("nextItemCode والقايمة لسه ما وصلتش", () => {
  it("undefined ⇒ ترجع أول كود بدل ما ترمي", () => {
    expect(nextItemCode(undefined)).toBe("1");
  });
  it("null ⇒ نفس الحاجة", () => {
    expect(nextItemCode(null)).toBe("1");
  });
});
