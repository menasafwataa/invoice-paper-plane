import { beforeEach, describe, expect, it } from "vitest";
import { COMPANY_ADMIN, deviceAllows, knownRole } from "./role-gate";
import { saveRoleOnDevice, forgetRoleOnDevice } from "./rep-scope";

describe("بوابة الدور", () => {
  beforeEach(() => {
    localStorage.clear();
    forgetRoleOnDevice();
  });

  it("بياخد الحكم من capabilities() نفسها — مش جدول صلاحيات تاني", () => {
    saveRoleOnDevice("u1", "manager");
    // إدارة الشركة: مالك ومدير أيوه
    expect(deviceAllows("u1", COMPANY_ADMIN)).toBe(true);
    // تغيير الأدوار: مالك بس — نفس حكم capabilities()
    expect(deviceAllows("u1", "manageTeam")).toBe(false);
  });

  it("المالك والمدير يعدّوا، المندوب لأ", () => {
    saveRoleOnDevice("u1", "owner");
    expect(deviceAllows("u1", COMPANY_ADMIN)).toBe(true);
    saveRoleOnDevice("u1", "manager");
    expect(deviceAllows("u1", COMPANY_ADMIN)).toBe(true);
    saveRoleOnDevice("u1", "rep");
    expect(deviceAllows("u1", COMPANY_ADMIN)).toBe(false);
  });

  it("دور مش معروف = مقفول، مش مفتوح", () => {
    // الجهاز لسه ما نزّلش نسخة الفريق: ما نعرفش إنه مندوب، فما نفتحش الزرار له.
    expect(knownRole("u-new")).toBeNull();
    expect(deviceAllows("u-new", COMPANY_ADMIN)).toBe(false);
    expect(deviceAllows(null, COMPANY_ADMIN)).toBe(false);
  });

  it("دور مستخدم تاني ما بيتسرّبش", () => {
    saveRoleOnDevice("u1", "owner");
    expect(deviceAllows("u2", COMPANY_ADMIN)).toBe(false);
  });
});

describe("الشاشات المقفولة", () => {
  it("النسخة الاحتياطية والاستيراد والشيكات كلهم بيسألوا نفس الدالة", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["backup", "import-legacy", "cheques"]) {
      const src = readFileSync(`src/routes/_authenticated/${f}.tsx`, "utf8");
      expect(src, f).toMatch(/deviceAllows\(/);
      expect(src, f).toMatch(/COMPANY_ADMIN/);
    }
  });
});
