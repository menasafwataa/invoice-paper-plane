import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * الأربعة عيوب (قايمة الـ١١٦: ٣٣ · ٧٢ · ١١٥ · ١١٦) — ١٩ ديسمبر ٢٠٢٦.
 *
 * السلوك نفسه متغطّي بالتشغيل في `scripts/pg-security-stock-company-check.mjs` على قاعدة حقيقية
 * (PGlite) مع الـRLS شغالة. الملف ده بيحرس الشكل: الميجريشن في الترتيب، والحراس في مكانهم،
 * والجهاز بيعرّف نفسه في كل طلب. لو حد شال سطر من دول، الاختبار بيفشل قبل ما يوصل لمينا.
 */
const MIGRATION = "supabase/migrations/20261219310000_device_scope_and_stock_guards.sql";
const sql = readFileSync(resolve(process.cwd(), MIGRATION), "utf8");
const client = readFileSync(resolve(process.cwd(), "src/integrations/supabase/client.ts"), "utf8");

describe("نطاق الشركة لكل جهاز (عيب ٣٣)", () => {
  it("جدول نطاق الجهاز موجود، وليه سياسة على صاحبه بس", () => {
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS public\.user_device_scope/);
    expect(sql).toMatch(/PRIMARY KEY \(user_id, device_id\)/);
    expect(sql).toMatch(/POLICY "user_device_scope own"[\s\S]*?user_id = auth\.uid\(\)/);
  });

  it("my_company_id بتقرا صف الجهاز الأول وبعدين صف الحساب", () => {
    const body = sql.slice(sql.indexOf("FUNCTION public.my_company_id()"));
    const device = body.indexOf("user_device_scope");
    const account = body.indexOf("public.user_scope s");
    expect(device).toBeGreaterThan(-1);
    expect(account).toBeGreaterThan(device);
  });

  it("الجهاز بيعرّف نفسه في كل طلب، والمعرّف واحد للبرنامج كله", () => {
    expect(client).toMatch(/headers\.set\('x-device-id', device\)/);
    expect(readFileSync(resolve(process.cwd(), "src/lib/device-id.ts"), "utf8")).toMatch(
      /install-device-id/,
    );
    // مفيش معرّف تاني بيتولد في مكان تاني: عدّاد الأجهزة بياخد نفس المعرّف.
    const ping = readFileSync(resolve(process.cwd(), "src/lib/install-ping.ts"), "utf8");
    expect(ping).toMatch(/import \{ deviceId \} from "@\/lib\/device-id"/);
    expect(ping).not.toMatch(/randomUUID/);
  });

  it("التبديل وشركة جديدة بيكتبوا صف الجهاز كمان", () => {
    const setScope = sql.slice(sql.indexOf("FUNCTION public.set_active_scope"));
    expect(setScope).toMatch(/INSERT INTO public\.user_device_scope/);
    const createCompany = sql.slice(sql.indexOf("FUNCTION public.create_company"));
    expect(createCompany).toMatch(/INSERT INTO public\.user_device_scope/);
  });
});

describe("عكس المخزون (عيب ٧٢)", () => {
  const body = sql.slice(
    sql.indexOf("FUNCTION public._reverse_invoice_stock"),
    sql.indexOf("FUNCTION public.delete_invoice"),
  );

  it("قفل على صف الفاتورة والعلم بيتصفّر، فنداءين ما بيخصموش مرتين", () => {
    expect(body).toMatch(/FOR UPDATE/);
    expect(body).toMatch(/IF NOT v_old\.stock_applied THEN RETURN; END IF;/);
    expect(body).toMatch(/UPDATE public\.invoices SET stock_applied = false/);
  });

  it("الدور: مالك/مدير، أو صاحب الفاتورة من جوه عملية مستند", () => {
    expect(body).toMatch(/public\.is_company_admin\(cid\)/);
    expect(body).toMatch(/app\.document_stock/);
    expect(body).toMatch(/not allowed to reverse stock/);
  });

  it("العملية المستندية بترفع العلم حوالين النداء وبترجّعه", () => {
    const del = sql.slice(sql.indexOf("FUNCTION public.delete_invoice"));
    expect(del).toMatch(/set_config\('app\.document_stock', '1', true\)[\s\S]*?_reverse_invoice_stock[\s\S]*?set_config\('app\.document_stock', '0', true\)/);
    const upd = sql.slice(sql.indexOf("FUNCTION public.update_invoice"));
    expect(upd.match(/set_config\('app\.document_stock', '1', true\)/g)?.length).toBe(2);
  });

  it("_apply_stock مش متاحة للمستخدم المسجّل", () => {
    expect(sql).toMatch(
      /REVOKE EXECUTE ON FUNCTION public\._apply_stock\(uuid, uuid, numeric\) FROM PUBLIC, anon, authenticated/,
    );
  });
});

describe("حدّ المرتجع (عيوب ١١٥ و١١٦)", () => {
  it("المقارنة بالوحدة الأساسية على الطرفين", () => {
    const body = sql.slice(sql.indexOf("FUNCTION public._check_return_limits"));
    expect(body).toMatch(/o\.qty \* greatest\(coalesce\(o\.unit_factor, 1\), 1\)/);
    expect(body).toMatch(/x\.qty \* greatest\(coalesce\(x\.unit_factor, 1\), 1\)/);
  });

  it("المرتجعات السابقة بتتعدّ للشركة كلها مش لمندوب واحد", () => {
    const body = sql.slice(sql.indexOf("FUNCTION public._check_return_limits"));
    expect(body).toMatch(/SECURITY DEFINER/);
    expect(body).toMatch(/xi\.company_id = cid/);
    expect(body).not.toMatch(/created_by = auth\.uid\(\)/);
  });

  it("حارس البند نفسه DEFINER كمان، وبيستثني الفاتورة اللي بتتحفظ", () => {
    const trigger = sql.slice(sql.indexOf("FUNCTION public.guard_return_quantity"));
    expect(trigger).toMatch(/SECURITY DEFINER/);
    expect(trigger).toMatch(/r\.id <> NEW\.invoice_id/);
  });
});

describe("الملف نفسه", () => {
  it("متسجل في الترتيب", () => {
    expect(readFileSync(resolve(process.cwd(), "migrations.order"), "utf8")).toContain(MIGRATION);
  });

  it("CREATE OR REPLACE بس: مفيش مسح جداول ولا تعديل بيانات", () => {
    expect(sql).not.toMatch(/\bDROP TABLE\b/i);
    expect(sql).not.toMatch(/\bTRUNCATE\b/i);
    // المسح الوحيد هو صف بند أو فاتورة بعينها (جوه `delete_invoice`/`update_invoice`)، مفيش مسح جدول.
    for (const line of sql.split("\n")) {
      if (/\bDELETE FROM\b/i.test(line)) expect(line).toMatch(/\bWHERE\b/i);
    }
  });
});
