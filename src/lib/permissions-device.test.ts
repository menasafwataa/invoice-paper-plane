/**
 * الصلاحيات على الجهاز: نفس مفاتيح القاعدة بالحرف، ونفس الافتراضيات، و«مش معروف» مش تخمين.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSION_KEYS, permissionDefault, permissionLabel, permissionState } from "./permissions-device";

const SQL = readFileSync(resolve(process.cwd(), "supabase/migrations/20261219220000_user_permissions.sql"), "utf8");

describe("مفاتيح الصلاحيات", () => {
  it("مطابقة بالحرف لقايمة permission_keys() في القاعدة", () => {
    const inSql = [...SQL.matchAll(/\('([a-z_]+)',\s*'([^']+)',\s*(\d+)\)/g)].map((m) => ({ key: m[1], label: m[2], sort: Number(m[3]) }));
    expect(inSql.length).toBe(20);
    expect(PERMISSION_KEYS.map((k) => ({ key: k.key, label: k.label, sort: k.sort }))).toEqual(inSql);
  });

  it("كل مفتاح له اسم عربي، والمفتاح المجهول بيرجّع نفسه", () => {
    expect(permissionLabel("suppliers")).toBe("الموردين");
    expect(permissionLabel("something_new")).toBe("something_new");
  });
});

describe("الافتراضي", () => {
  it("المالك دايماً مسموح — عشان ما يقفلش نفسه برّه", () => {
    for (const k of PERMISSION_KEYS) expect(permissionDefault("owner", k.key)).toBe(true);
  });

  it("المندوب: الموردين وتكلفة الشراء مقفولين، والباقي مفتوح", () => {
    expect(permissionDefault("rep", "suppliers")).toBe(false);
    expect(permissionDefault("rep", "purchase_cost")).toBe(false);
    expect(permissionDefault("rep", "products")).toBe(true);
    expect(permissionDefault("rep", "backup")).toBe(true);
  });

  it("المدير مفتوح له كل حاجة افتراضيًا", () => {
    for (const k of PERMISSION_KEYS) expect(permissionDefault("manager", k.key)).toBe(true);
  });
});

describe("الحكم التلاتي", () => {
  const cache = { companyId: "co1", at: 1, rows: { suppliers: true, profits: false } };

  it("صف المستخدم بيسبق الافتراضي في الاتجاهين", () => {
    expect(permissionState(cache, "rep", "suppliers")).toBe("allowed");
    expect(permissionState(cache, "manager", "profits")).toBe("denied");
  });

  it("مالوش صف = افتراضي الدور", () => {
    expect(permissionState({ companyId: "co1", at: 1, rows: {} }, "rep", "suppliers")).toBe("denied");
    expect(permissionState({ companyId: "co1", at: 1, rows: {} }, "rep", "customers")).toBe("allowed");
  });

  it("دور مش معروف وصلاحيات مش نازلة = «مش معروف»، مش «مقفول»", () => {
    expect(permissionState(null, null, "customers")).toBe("unknown");
    expect(permissionState({ companyId: "co1", at: 1, rows: {} }, null, "customers")).toBe("unknown");
  });
});
