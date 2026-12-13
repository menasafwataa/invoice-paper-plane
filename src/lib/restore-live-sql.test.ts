import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The restore runs inside the database, so a column that does not exist there is not caught by any
 * app test. Both of these were live on the real database on 13 December and each one stopped a
 * restore on its own: the preview answered 42703 `column x.id does not exist`, and restore_backup_v2
 * answered 42703 `column m.id does not exist` on the warehouses step.
 */
const DIR = resolve(process.cwd(), "supabase/migrations");

/** The file that leaves the last word on a function: the newest migration that redefines it. */
function newestDefinition(fn: string): { file: string; sql: string } {
  const files = readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const file = files[i] ?? "";
    const sql = readFileSync(resolve(DIR, file), "utf8");
    if (new RegExp(`create or replace function public\\.${fn}\\b`, "i").test(sql)) return { file, sql };
  }
  throw new Error(`no migration defines ${fn}`);
}

describe("the restore as the database will run it", () => {
  it("never asks company_members for an id it does not have", () => {
    const { file, sql } = newestDefinition("restore_backup_v2");
    // company_members is keyed by (company_id, user_id); warehouses.member_id holds a user_id.
    expect(file).toBeTruthy();
    expect(sql).not.toMatch(/\bm\.id\s*=\s*r\.member_id/i);
    expect(sql).toMatch(/m\.company_id\s*=\s*cid\s+and\s+m\.user_id\s*=\s*r\.member_id/i);
  });

  it("counts conflicts by id only on tables that have one", () => {
    const { sql } = newestDefinition("restore_backup_preview");
    // product_stock has no id column, so the count-by-id has to be behind the column check.
    const guard = sql.indexOf("has_column(t, 'id')");
    const byId = sql.indexOf("x.id = r.id");
    expect(guard).toBeGreaterThan(-1);
    expect(byId).toBeGreaterThan(guard);
    // Exactly one place runs the by-id count, and it is the guarded one.
    expect(sql.split("x.id = r.id").length - 1).toBe(1);
  });
});
