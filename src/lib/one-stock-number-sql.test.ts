import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The rule the app already runs on: products.qty is the company total and product_stock is its
 * split across warehouses, so the rows have to add up to the total. Quantities that came in without
 * a warehouse (imported invoices, invoices from before warehouses existed) left the two numbers
 * different, and each screen read a different one.
 *
 * These read the migration as text: the file is what ships to the SQL editor.
 */
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");
const FILE = "20261208060000_one_stock_number.sql";
const SQL = readFileSync(resolve(MIGRATIONS, FILE), "utf8");

describe("one stock number", () => {
  it("is the newest word on the stock triggers", () => {
    const later = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => f > FILE)
      .filter((f) => /_stock_total_follows_warehouses|reconcile_product_stock/.test(readFileSync(resolve(MIGRATIONS, f), "utf8")));
    expect(later).toEqual([]);
  });

  it("puts the difference on the main warehouse and runs once", () => {
    expect(SQL).toContain("public._ensure_main_warehouse(r.company_id)");
    expect(SQL).toContain("perform public._apply_stock(r.id, w, d)");
    expect(SQL).toContain("select public.reconcile_product_stock();");
  });

  it("does not let the total bounce back onto the main warehouse", () => {
    const trigger = SQL.slice(SQL.indexOf("public._stock_total_follows_warehouses()"));
    expect(trigger).toContain("app.skip_stock_sync");
    expect(trigger).toContain("coalesce(qty, 0) <> total");
  });

  it("only touches stock for a company the caller runs", () => {
    expect(SQL).toContain("public.is_company_admin(cid)");
  });
});
