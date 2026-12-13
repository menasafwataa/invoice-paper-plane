import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * activity_log.id is an identity column, so an insert that names a value for it is refused:
 * `cannot insert a non-DEFAULT value into column "id"`. That is why a restore always reported
 * `lost: activity_log` and the movement log never came back.
 */
const DIR = resolve(process.cwd(), "supabase/migrations");

function newestDefinition(fn: string): string {
  const files = readdirSync(DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const sql = readFileSync(resolve(DIR, files[i] ?? ""), "utf8");
    if (new RegExp(`create or replace function public\\.${fn}\\b`, "i").test(sql)) return sql;
  }
  throw new Error(`no migration defines ${fn}`);
}

describe("restoring the movement log", () => {
  it("leaves a numeric id to the database and keeps a uuid id from the file", () => {
    const sql = newestDefinition("restore_extra_v2");
    // The column list is built from the table, minus `id` when that id is not a uuid: activity_log's
    // id is an identity number, and an explicit value there is refused (and would clash anyway).
    expect(sql).toMatch(/not \(a\.attname = 'id' and a\.atttypid <> 'uuid'::regtype\)/);
    expect(sql).toMatch(/insert into public\.%1\$I \(%2\$s\) select %2\$s from jsonb_populate_recordset/i);
    expect(sql).not.toMatch(/overriding system value/i);
  });

  it("keeps every table it already carried", () => {
    const sql = newestDefinition("restore_extra_v2");
    for (const t of ["cheques", "quotations", "customer_visits", "price_lists", "product_categories", "orders", "wanted_items", "activity_log", "product_stock", "company_settings", "branches"]) {
      expect(sql).toContain(`'${t}'`);
    }
  });
});
