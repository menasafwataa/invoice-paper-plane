import { beforeEach, describe, expect, it } from "vitest";
import { wipeMyDataOnDevice } from "./wipe-device";

/**
 * **«امسح بياناتي» على الجهاز** (٢٥ ديسمبر ٢٠٢٦، vc285).
 *
 * الزر كان بيحذف من السيرفر بس، والشركة المحلية مالهاش سيرفر — فالمستخدم مكانش قادر ينضّف جهازه.
 * القاعدة: بيانات المستخدم تتمسح، والجلسة والترخيص والنسخ الاحتياطية **متبقاش**.
 */
const UID = "u-1";

describe("مسح بياناتي على الجهاز", () => {
  beforeEach(() => localStorage.clear());

  it("بيشيل بيانات المستخدم ويسيب الجلسة والنسخة الاحتياطية", async () => {
    localStorage.setItem(`owrites-v1:${UID}`, "[]");
    localStorage.setItem(`ocache-v1:${UID}`, "{}");
    localStorage.setItem(`order-done-v1:${UID}`, JSON.stringify({ o1: "inv-1" }));
    localStorage.setItem(`party-locations-v:${UID}`, "{}");
    localStorage.setItem("sb-local-auth-token", "session");
    localStorage.setItem(`backup-last-file:${UID}`, "backup.json");

    const removed = await wipeMyDataOnDevice(UID);

    expect(removed).toBeGreaterThanOrEqual(3);
    expect(localStorage.getItem(`order-done-v1:${UID}`)).toBeNull();
    expect(localStorage.getItem(`owrites-v1:${UID}`)).toBeNull();
    // ممنوع يتمسحوا: الجلسة (وإلا المستخدم يتطرد) والنسخة (طريق الرجوع الوحيد).
    expect(localStorage.getItem("sb-local-auth-token")).toBe("session");
    expect(localStorage.getItem(`backup-last-file:${UID}`)).toBe("backup.json");
  });
});
