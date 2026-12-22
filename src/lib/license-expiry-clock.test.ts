import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { daysLeft, activeLicense, saveLicense } from "./license";
import { resetFloorForTests } from "./license-floor";

/**
 * عيب #١٧ من مراجعة المدفوعات (٢٢ ديسمبر ٢٠٢٦): فحص صلاحية الكود كان بياخد `Date.now()`، و
 * `activeLicense()`/`isPaid()` بياخدوا `effectiveNow()` (ساعة الجهاز أو أرضية السيرفر لو أعلى).
 * جهاز ساعته ورا كان بيقبل كود خلص وبعدها يقفله — قرارين متضادين على نفس الكود.
 */
const FLOOR_KEY = "license-floor";

describe("صلاحية الترخيص مع ساعة ورا", () => {
  beforeEach(() => {
    resetFloorForTests();
    vi.useFakeTimers();
    // ساعة الجهاز على ٢٠٢٦-٠١-٠١، والترخيص بيخلص ٢٠٢٦-٠٦-٣٠.
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    saveLicense({ phone: "201227525066", expires: "2026-06-30", code: "x", device: "d" } as never);
  });
  afterEach(() => {
    localStorage.removeItem(FLOOR_KEY);
    resetFloorForTests();
    vi.useRealTimers();
  });

  it("أرضية السيرفر بعد الانتهاء ⇒ الترخيص مش شغّال، حتى والساعة ورا", () => {
    // الترخيص سليم بالساعة (يناير قبل يونيو).
    expect(activeLicense()).not.toBeNull();
    // لكن آخر وقت سيرفر شفناه كان بعد الانتهاء.
    localStorage.setItem(FLOOR_KEY, String(new Date("2026-07-01T00:00:00Z").getTime()));
    expect(activeLicense()).toBeNull();
  });

  it("الأيام الفاضلة بتتحسب بالأرضية كمان، مش بالساعة اللي ورا", () => {
    localStorage.setItem(FLOOR_KEY, String(new Date("2026-06-25T00:00:00Z").getTime()));
    expect(daysLeft({ phone: "201227525066", expires: "2026-06-30", code: "x", device: "d" } as never)).toBeLessThanOrEqual(6);
  });
});
