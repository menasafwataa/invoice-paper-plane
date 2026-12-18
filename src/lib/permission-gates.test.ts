/**
 * بوابات الصلاحيات: الشاشة المقفولة بتقول «مش مسموح» بسببها، والحساب المقفول ما بيفتحش البرنامج.
 * الاختبارات دي بتقفل الباب اللي كان مفتوح: صلاحية في القاعدة من غير شاشة، وحساب مقفول من غير رسالة.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("شاشات مقفولة بصلاحية", () => {
  const gated: Array<[string, string]> = [
    ["src/routes/_authenticated/backup.tsx", "backup"],
    ["src/routes/_authenticated/products.tsx", "products"],
    ["src/routes/_authenticated/inventory.tsx", "stock"],
    ["src/routes/_authenticated/activation-requests.tsx", "activations"],
  ];

  for (const [file, permission] of gated) {
    it(`${file} بيسأل صلاحية «${permission}»`, () => {
      const src = read(file);
      expect(src).toMatch(new RegExp(`<PermissionGate permission="${permission}">`));
      expect(src).toMatch(/from "@\/components\/app\/NotAllowed"/);
    });
  }

  it("البوابة بتفرّق «مقفول» من «لسه ما نزلتش»", () => {
    const gate = read("src/components/app/NotAllowed.tsx");
    expect(gate).toMatch(/state === "unknown"/);
    expect(gate).toMatch(/مش مسموح لك/);
  });
});

describe("شاشة الصلاحيات", () => {
  it("موجودة في الإعدادات وبترسم صفوف الأدوار والأشخاص", () => {
    expect(read("src/routes/_authenticated/settings.tsx")).toMatch(/key: "permissions"/);
    const section = read("src/components/app/PermissionsSection.tsx");
    expect(section).toMatch(/saveRolePermission/);
    expect(section).toMatch(/saveUserPermission/);
    expect(section).toMatch(/clearUserPermissions/);
    // المالك دايماً كامل: الشاشة ما بتعرضش مفتاح للمالك أصلاً
    expect(section).toMatch(/isOwner/);
  });
});

describe("قفل الحساب", () => {
  it("صاحب الحساب بيقفل ويفتح من شاشة الفريق", () => {
    const team = read("src/components/app/TeamSection.tsx");
    expect(team).toMatch(/setMemberActive/);
    expect(team).toMatch(/اقفل الحساب/);
    expect(team).toMatch(/افتح الحساب/);
  });

  it("الحساب المقفول بيشوف رسالة، ونسخة جهازه بتتمسح", () => {
    const route = read("src/routes/_authenticated/route.tsx");
    expect(route).toMatch(/is_active === false/);
    expect(route).toMatch(/الحساب مقفول/);
    expect(route).toMatch(/clearOfflineMirror\(user\.id\)/);
  });
});
