import { beforeEach, describe, expect, it } from "vitest";
import { effectiveNow, noteServerTime, resetFloorForTests, serverFloor } from "./license-floor";
import { activeLicense, saveLicense } from "./license";

const DAY = 86_400_000;

/**
 * الأرضية الزمنية: أي رد من السيرفر بيرفع `license-floor`، ومابتنزلش أبدًا. التحقق من الانتهاء
 * بيقارن بـ`max(ساعة الجهاز, الأرضية)` — فمسح بيانات التطبيق (اللي بيصفّر `license-seen-at`) مابقاش
 * يفتح كود منتهي. سلوك «ساعة راجعة = مش مدفوع» متغطي في `license-guard.test.ts` بكود موقّع حقيقي.
 */
describe("أرضية وقت السيرفر", () => {
  beforeEach(() => {
    resetFloorForTests();
    localStorage.clear();
  });

  it("بترتفع بالوقت الجاي من السيرفر ومابتقلّش أبدًا", () => {
    const t = Date.now();
    noteServerTime(t + 10 * DAY);
    expect(serverFloor()).toBe(Math.round(t + 10 * DAY));
    // رد متأخر بوقت أقدم ما بينزّلهاش
    noteServerTime(t + 5 * DAY);
    expect(serverFloor()).toBe(Math.round(t + 10 * DAY));
  });

  it("الوقت المحسوب بيه الترخيص = الأكبر بين ساعة الجهاز والأرضية", () => {
    const t = Date.now();
    noteServerTime(t + 3 * DAY);
    expect(effectiveNow(t)).toBe(Math.round(t + 3 * DAY));
    // ساعة الجهاز بعد الأرضية: هي اللي تتحسب
    expect(effectiveNow(t + 5 * DAY)).toBe(t + 5 * DAY);
  });

  it("كود منتهي ما بيفتحش لو الأرضية عدّت تاريخه — حتى لو ساعة الجهاز رجعت لورا", () => {
    const t = Date.now();
    const expiry = new Date(t - DAY).toISOString().slice(0, 10); // انتهى إمبارح
    saveLicense({ code: "x", expires: expiry, phone: "201227525066", device: "dev" });
    // الساعة اتظبطت لورا شهر — بس الأرضية من السيرفر النهاردة
    noteServerTime(t);
    expect(activeLicense()).toBeNull();
  });

  it("كود سليم لسه ما انتهاش بيفتح عادي لو الأرضية قبله", () => {
    const t = Date.now();
    const expiry = new Date(t + 30 * DAY).toISOString().slice(0, 10);
    saveLicense({ code: "x", expires: expiry, phone: "201227525066", device: "dev" });
    noteServerTime(t);
    expect(activeLicense()).not.toBeNull();
  });
});
