import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";

/**
 * مندوب يشوف فرع تاني = تسريب بيانات. الحارس ده بيثبت إن كل جدول فيه `branch_id` ليه سياسة فرع،
 * وإن الميجريشن اللي بتغطي `stock_movements` موجودة في الترتيب.
 */
const MIGRATION = "supabase/migrations/20261218150000_branch_scope_stock_movements.sql";

describe("سياسة الفرع على المخزون", () => {
  it("الميجريشن موجودة وفي الترتيب", () => {
    expect(existsSync(MIGRATION)).toBe(true);
    expect(readFileSync("migrations.order", "utf8")).toContain(MIGRATION);
  });

  it("بتضيف سياسة branch scope على stock_movements — نفس قاعدة _branch_ok", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    expect(sql).toMatch(/CREATE POLICY "branch scope" ON public\.stock_movements/);
    expect(sql).toMatch(/my_branch_id\(\)/);
    expect(sql).toMatch(/role IN \('owner','manager'\)/);
  });

  it("بتفشل لو جدول جديد فيه branch_id من غير سياسة", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    expect(sql).toMatch(/RAISE EXCEPTION 'الجدول % فيه branch_id/);
  });

  it("آمنة تتشغّل أكتر من مرة", () => {
    const sql = readFileSync(MIGRATION, "utf8");
    expect(sql).toMatch(/DROP POLICY IF EXISTS "branch scope" ON public\.stock_movements/);
    expect(sql).not.toMatch(/UPDATE public\./);
    expect(sql).not.toMatch(/DELETE FROM public\./);
  });
});
