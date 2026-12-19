import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * ثغرة أمان: دوال SECURITY DEFINER داخلية من غير فحص شركة، متاحة لـ`authenticated`. الـRLS مش
 * بتتنفّذ جوّاها، فأي حساب مسجّل كان يقدر يحرّك مخزون شركة تانية بمعرّف صنف.
 */
const MIGRATION = "supabase/migrations/20261218190000_harden_internal_helpers.sql";

describe("الدوال الداخلية", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  it("كل دالة داخلية بتفحص الشركة قبل ما تكتب", () => {
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\._apply_stock/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\._reverse_invoice_stock/);
    expect(sql).toMatch(/CREATE OR REPLACE FUNCTION public\._ensure_main_warehouse/);
    const fns = sql.split("CREATE OR REPLACE FUNCTION").slice(1);
    for (const fn of fns) expect(fn.slice(0, fn.indexOf("$$;", fn.indexOf("AS $$")))).toMatch(/my_company_id|cid <> mine/);
  });

  it("الصنف والمخزن والفاتورة بيتفحصوا بالشركة", () => {
    expect(sql).toMatch(/p\.company_id = cid/);
    expect(sql).toMatch(/w\.company_id = cid/);
    expect(sql).toMatch(/WHERE id = p_inv AND company_id = cid/);
  });

  it("في حارس بيكشف أي دالة داخلية تانية من غير فحص — تحذير مش استثناء، والسبب مكتوب", () => {
    expect(sql).toMatch(/prosecdef/);
    // الحارس بيقول اسم الدالة اللي من غير فحص. **تحذير مش استثناء** بقصد: شرط الـAND/OR في الفحص
    // بيلقط `_session_uid` وهي مش ثغرة، وملف بيرمي استثناء في آخره بيرجّع الإصلاحات اللي جواه
    // كلها — يعني حارس بيوقف الميجريشن بدل ما يصلّح. القرار مكتوب في الملف نفسه (سطر ٢٣٩).
    expect(sql).toMatch(/RAISE WARNING 'الدالة الداخلية/);
    expect(sql).toMatch(/تحذير مش استثناء/);
    expect(sql).not.toMatch(/RAISE EXCEPTION 'الدالة الداخلية/);
  });

  it("في الترتيب وآمنة تتشغّل أكتر من مرة", () => {
    expect(readFileSync("migrations.order", "utf8")).toContain(MIGRATION);
    expect(sql).not.toMatch(/DELETE FROM/);
  });
});
