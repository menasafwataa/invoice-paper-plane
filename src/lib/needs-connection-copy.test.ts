import { describe, expect, it } from "vitest";
import { NEEDS_CONNECTION_PAGE } from "./offline-errors";

/**
 * رسالة الصفحة اللي بياناتها مش محمّلة ما تقولش «محتاجة نت» (٢٠ ديسمبر ٢٠٢٦).
 *
 * الجهاز بيبقى متصل واللي ناقص هو البيانات، ومينا بيقرا الرسالة ويحكم على البرنامج منها.
 */
describe("رسالة الصفحة الناقصة", () => {
  it("ما بتقولش «محتاجة نت»", () => {
    expect(NEEDS_CONNECTION_PAGE).not.toContain("محتاجة نت");
  });

  it("بتقول إن اللي ناقص هو التنزيل", () => {
    expect(NEEDS_CONNECTION_PAGE).toContain("تنزيل");
  });
});
