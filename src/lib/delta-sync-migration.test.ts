import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * `created_at` تاريخ الفاتورة (backdating)، فمينفعش يبقى علامة مزامنة. الحارس ده بيثبت إن الخمسة
 * جداول عندهم `updated_at` + trigger + فهرس.
 */
const MIGRATION = "supabase/migrations/20261218210000_updated_at_for_delta.sql";

describe("updated_at للمزامنة التفاضلية", () => {
  const sql = readFileSync(MIGRATION, "utf8");

  it("الخمسة جداول مذكورين — بالاسم الصح rep_advances", () => {
    for (const t of ["invoices", "invoice_items", "payments", "expenses", "rep_advances"]) {
      expect(sql).toContain(`'${t}'`);
    }
    expect(sql).not.toMatch(/'advances'/);
  });

  it("trigger قبل أي update بيختم الوقت", () => {
    expect(sql).toMatch(/BEFORE UPDATE/);
    expect(sql).toMatch(/new\.updated_at := now\(\)/);
  });

  it("فهرس على (company_id, updated_at)", () => {
    expect(sql).toMatch(/company_id, updated_at/);
  });

  it("في الترتيب وآمنة تتشغّل أكتر من مرة", () => {
    expect(readFileSync("migrations.order", "utf8")).toContain(MIGRATION);
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS updated_at/);
    expect(sql).toMatch(/DROP TRIGGER IF EXISTS/);
  });
});
