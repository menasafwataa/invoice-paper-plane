import { describe, expect, it } from "vitest";
import { cairoDay } from "./cairo-time";
import { dayKey } from "./accounting";

/**
 * **يوم المستند تعريف واحد** (مراجعة الأداء، ١٩ ديسمبر ٢٠٢٦).
 *
 * كان فيه تلات تعريفات: `cairoDay` (القاهرة)، و`dayKey` بـ`getFullYear/getMonth/getDate`
 * (توقيت **الجهاز**)، و`slice(0,10)` على الـISO (توقيت **UTC**). نفس الحركة كانت تتحسب في يوم
 * مختلف حسب الشاشة وحسب توقيت الموبايل. الاتنين بقوا `cairoDay`.
 */
describe("يوم المستند", () => {
  it("حركة ٠٠:٣٠ القاهرة = يوم القاهرة، مش يوم UTC اللي فات", () => {
    const iso = "2026-12-18T22:30:00.000Z"; // ١٩ ديسمبر ٠٠:٣٠ بتوقيت القاهرة
    expect(cairoDay(iso)).toBe("2026-12-19");
    expect(iso.slice(0, 10)).toBe("2026-12-18"); // ده اللي كان بيستخدم في مطابقة الأرصدة
    expect(dayKey(new Date(iso))).toBe("2026-12-19");
  });

  it("وحركة ٢٣:٣٠ القاهرة تفضل في نفس يومها", () => {
    const iso = "2026-12-19T21:30:00.000Z";
    expect(dayKey(new Date(iso))).toBe("2026-12-19");
  });
});
