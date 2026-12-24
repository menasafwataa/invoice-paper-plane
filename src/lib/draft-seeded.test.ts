import { describe, expect, it } from "vitest";
import { productsFromDevice } from "./data";
import { shouldWriteDraft } from "./invoice-draft";

/**
 * **مسودة المستند المعمّر + أصناف الجهاز** (٢٥ ديسمبر ٢٠٢٦، vc274).
 */
describe("كتابة مسودة المستند المعمّر", () => {
  it("بنود من مستند أصل + مفيش تغيير بإيد ⇒ بيتكتب مسودة فورًا (حتى قبل ما الخط الأساسي يتسجّل)", () => {
    expect(shouldWriteDraft({ dirty: false, seededFromSource: true, itemsCount: 4, baselineReady: false })).toBe(true);
  });

  it("شاشة فاضية ⇒ ما بتكتبش مسودة", () => {
    expect(shouldWriteDraft({ dirty: false, seededFromSource: true, itemsCount: 0, baselineReady: true })).toBe(false);
    expect(shouldWriteDraft({ dirty: false, seededFromSource: false, itemsCount: 0, baselineReady: true })).toBe(false);
  });

  it("أي تغيير بإيد ⇒ بيتكتب مسودة زي الأول", () => {
    expect(shouldWriteDraft({ dirty: true, seededFromSource: false, itemsCount: 1, baselineReady: true })).toBe(true);
  });
});

describe("أصناف الشاشة من الجهاز", () => {
  it("وضع غير معروف (مش مسموح بالدفع) ⇒ من الجهاز", () => {
    expect(productsFromDevice("u1", false)).toBe(true);
  });

  it("مسموح بالدفع ⇒ من السيرفر", () => {
    expect(productsFromDevice("u1", true)).toBe(false);
  });

  it("مفيش مستخدم ⇒ من السيرفر (نفس السلوك القديم)", () => {
    expect(productsFromDevice(null, false)).toBe(false);
  });
});
