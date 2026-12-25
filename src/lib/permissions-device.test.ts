/**
 * الصلاحيات على الجهاز: نفس مفاتيح القاعدة بالحرف، ونفس الافتراضيات، و«مش معروف» مش تخمين.
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSION_KEYS, permissionDefault, permissionLabel, permissionState } from "./permissions-device";

/**
 * أحدث تعريف لـ`permission_keys()`: الملفات بترتيب الاسم، وآخر ملف بيعرّف الدالة هو الحكم.
 * (ميجريشن ٢٤ ديسمبر زوّد مفتاح «فواتير الشراء»، فالقايمة اتغيّرت والقاعدة هي المرجع.)
 */
function newestSql(name: string): string {
  const dir = resolve(process.cwd(), "supabase/migrations");
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  const withFn = files.filter((f) => readFileSync(resolve(dir, f), "utf8").includes(`FUNCTION public.${name}`));
  return readFileSync(resolve(dir, withFn[withFn.length - 1]!), "utf8");
}
const SQL = newestSql("permission_keys");

describe("مفاتيح الصلاحيات", () => {
  it("مطابقة بالحرف لقايمة permission_keys() في القاعدة", () => {
    const body = SQL.slice(SQL.indexOf("FUNCTION public.permission_keys"));
    const inSql = [...body.matchAll(/\('([a-z_]+)',\s*'([^']+)',\s*(\d+)\)/g)].map((m) => ({ key: m[1], label: m[2], sort: Number(m[3]) }));
    expect(inSql.length).toBe(PERMISSION_KEYS.length);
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

  /**
   * **قرار مينا (٢٥ ديسمبر ٢٠٢٦):** المندوب ممنوع افتراضيًا من **إدارة المستخدمين والإعدادات
   * والنسخة الاحتياطية** — ما يديرش مستخدمين، ولا يغيّر إعدادات الشركة، ولا ياخد نسخة من شغل
   * الشركة كله. المالك بيفتحهم لو حب. تعديل/حذف فواتير المندوب نفسه سايبينها مفتوحة.
   */
  it("المندوب: الموردين وتكلفة الشراء وفواتير الشراء وإدارة المستخدمين والإعدادات والنسخة مقفولين", () => {
    expect(permissionDefault("rep", "suppliers")).toBe(false);
    expect(permissionDefault("rep", "purchase_cost")).toBe(false);
    expect(permissionDefault("rep", "purchase_invoices")).toBe(false);
    expect(permissionDefault("rep", "users")).toBe(false);
    expect(permissionDefault("rep", "settings")).toBe(false);
    expect(permissionDefault("rep", "backup")).toBe(false);
    expect(permissionDefault("rep", "products")).toBe(true);
    expect(permissionDefault("rep", "invoice_edit_delete")).toBe(true);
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
