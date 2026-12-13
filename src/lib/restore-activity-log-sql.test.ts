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
  it("inserts rows with their own ids into an identity column", () => {
    const sql = newestDefinition("restore_extra_v2");
    expect(sql).toMatch(/insert into public\.%1\$I overriding system value select r\.\*/i);
  });

  it("keeps every table it already carried", () => {
    const sql = newestDefinition("restore_extra_v2");
    for (const t of ["cheques", "quotations", "customer_visits", "price_lists", "product_categories", "orders", "wanted_items", "activity_log", "product_stock", "company_settings", "branches"]) {
      expect(sql).toContain(`'${t}'`);
    }
  });
});
