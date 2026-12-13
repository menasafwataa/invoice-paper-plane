import { describe, expect, it } from "vitest";
import { chequeDay } from "./data";
import { cairoDay } from "./cairo-time";

/**
 * يوم الشيك لازم يفضل هو نفسه على أي موبايل. كان بيتبني على «منتصف نهار توقيت الجهاز»، فموبايل
 * بعيد عن القاهرة (UTC+14 أو UTC-11) كان بيسجّل الشيك في يوم تاني غير اللي مكتوب على الورقة.
 */
describe("chequeDay", () => {
  it("نفس اليوم اللي مكتوب على الشيك، على القاهرة", () => {
    for (const d of ["2026-12-12", "2026-01-01", "2026-06-30", "2027-03-15"]) {
      expect(cairoDay(chequeDay(d))).toBe(d);
    }
  });
  it("بيفضل نفس اللحظة مهما كان توقيت الجهاز (منتصف نهار UTC)", () => {
    expect(chequeDay("2026-12-12")).toBe("2026-12-12T12:00:00.000Z");
  });
  it("مدخل غلط مايكسرش الحفظ", () => {
    expect(Number.isNaN(Date.parse(chequeDay("")))).toBe(false);
  });
});
