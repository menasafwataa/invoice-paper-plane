import { beforeEach, describe, expect, it } from "vitest";
import { MANAGERS_ONLY, knownRole, roleAllows } from "./role-gate";
import { saveRoleOnDevice, forgetRoleOnDevice } from "./rep-scope";

describe("بوابة الدور", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetRoleOnDevice();
  });

  it("المالك والمدير يعدّوا، المندوب لأ", () => {
    saveRoleOnDevice("u1", "owner");
    expect(roleAllows("u1", MANAGERS_ONLY)).toBe(true);
    saveRoleOnDevice("u1", "manager");
    expect(roleAllows("u1", MANAGERS_ONLY)).toBe(true);
    saveRoleOnDevice("u1", "rep");
    expect(roleAllows("u1", MANAGERS_ONLY)).toBe(false);
  });

  it("دور مش معروف = مقفول، مش مفتوح", () => {
    // الجهاز لسه ما نزّلش نسخة الفريق: ما نعرفش إنه مندوب، فما نفتحش الزرار له.
    expect(knownRole("u-new")).toBeNull();
    expect(roleAllows("u-new", MANAGERS_ONLY)).toBe(false);
    expect(roleAllows(null, MANAGERS_ONLY)).toBe(false);
  });

  it("دور مستخدم تاني ما بيتسرّبش", () => {
    saveRoleOnDevice("u1", "owner");
    expect(roleAllows("u2", MANAGERS_ONLY)).toBe(false);
  });
});
