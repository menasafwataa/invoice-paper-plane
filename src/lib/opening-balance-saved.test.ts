import { describe, expect, it } from "vitest";
import { openingBalanceKept } from "./data";

/**
 * «رصيد افتتاحي ١٠٠» بيتكتب في الفورم والحفظ يقول «تم» والسجل يفضل ٠ (٢٠ ديسمبر ٢٠٢٦).
 * الحفظ بقى بيتأكد من الرقم اللي رجع من القاعدة، ولو مختلف بيرمي خطأ مقروء.
 */
describe("الرصيد الافتتاحي — التحقق بعد الحفظ", () => {
  it("نفس الرقم: تمام", () => {
    expect(openingBalanceKept(100, 100)).toBe(true);
    expect(openingBalanceKept("100", 100)).toBe(true);
    expect(openingBalanceKept(100.004, 100)).toBe(true);
  });

  it("رجع صفر أو رقم تاني: مش تمام", () => {
    expect(openingBalanceKept(100, 0)).toBe(false);
    expect(openingBalanceKept(100, 99)).toBe(false);
    expect(openingBalanceKept(100, null)).toBe(false);
  });

  it("مبعتناش رصيد افتتاحي أصلًا (مندوب): مش بنحكم", () => {
    expect(openingBalanceKept(undefined, 0)).toBe(true);
    expect(openingBalanceKept(null, 0)).toBe(true);
  });
});
