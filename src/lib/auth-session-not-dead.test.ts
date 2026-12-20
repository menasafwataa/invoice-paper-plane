import { describe, expect, it } from "vitest";
import { isSessionRejection } from "@/lib/auth-session";

/**
 * **«already used» مش جلسة ميتة** (٢٠ ديسمبر ٢٠٢٦): تجديدين بنفس الـrefresh token (تليفون بطيء، أو
 * تجديد تلقائي وتجديد من الفحص في نفس اللحظة) ⇒ التاني بياخد `already used`. قبل كده ده كان بيتقرا
 * رفض ⇒ مسح الجلسة وتوجيه لشاشة الدخول، يعني طرد المستخدم على أسوأ شبكة.
 */
describe("تمييز رفض الجلسة", () => {
  it("refresh token already used ⇒ مش رفض (نقرا الجلسة المحفوظة تاني)", () => {
    expect(isSessionRejection({ message: "Invalid Refresh Token: Refresh Token Already Used" })).toBe(false);
    expect(isSessionRejection({ code: "refresh_token_already_used", message: "already used" })).toBe(false);
  });

  it("الرفض الحقيقي لسه رفض", () => {
    expect(isSessionRejection({ status: 401, message: "Invalid Refresh Token" })).toBe(true);
    expect(isSessionRejection({ message: "refresh_token_not_found" })).toBe(true);
  });
});
