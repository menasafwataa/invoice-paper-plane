import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const dir = resolve(process.cwd(), "supabase/migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const newest = files.filter((f) => f.includes("import_qty_insert_only"));
const body = newest.length ? readFileSync(resolve(dir, newest[0]!), "utf8") : "";

describe("استيراد الأصناف: الكمية على الإدخال بس", () => {
  it("الـmigration موجود", () => {
    expect(newest).toHaveLength(1);
  });

  it("فرع التحديث مش بيكتب qty", () => {
    expect(body).not.toContain("v_set := v_set || ', qty");
  });

  it("فرع الإدخال لسه بيكتب qty", () => {
    expect(body).toContain("v_ins_cols := v_ins_cols || ', qty'");
  });

  it("الدالة معادة التعريف بنفس التوقيع والصلاحيات", () => {
    expect(body).toContain("CREATE OR REPLACE FUNCTION public.import_master_data(p_kind text, p_rows jsonb)");
    expect(body).toContain("revoke all on function public.import_master_data(text, jsonb) from public, anon");
    expect(body).toContain("grant execute on function public.import_master_data(text, jsonb) to authenticated");
  });
});
