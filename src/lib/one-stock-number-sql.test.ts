import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * The rule the app already runs on: products.qty is the company total and product_stock is its
 * split across warehouses, so the rows have to add up to the total. Quantities that came in without
 * a warehouse (imported invoices, invoices from before warehouses existed) left the two numbers
 * different, and each screen read a different one.
 *
 * These read the newest version as text: it is what ships to the SQL editor, and it has to run
 * there with no signed-in user - the first version called my_company_id() while the function was
 * being set up and died with «Failed to check user auth status».
 */
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");
const FILE = "20261208080000_one_stock_number_no_auth.sql";
const SQL = readFileSync(resolve(MIGRATIONS, FILE), "utf8");

describe("one stock number, runnable from the SQL editor", () => {
  it("is the newest word on the stock functions and trigger", () => {
    const later = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => f > FILE)
      .filter((f) => /_stock_total_follows_warehouses|reconcile_product_stock|stock_drift/.test(readFileSync(resolve(MIGRATIONS, f), "utf8")));
    expect(later).toEqual([]);
  });

  it("never touches the session while the functions are being defined", () => {
    // The declaration block is the part that runs before any check: no auth, no company lookup.
    expect(SQL).toContain("cid uuid := p_company;");
    expect(stripComments(SQL)).not.toContain("cid uuid := coalesce(p_company, public.my_company_id())");
  });

  it("reads the session without letting a missing one throw", () => {
    expect(SQL).toContain("create or replace function public._session_uid()");
    expect(SQL).toContain("exception when others then");
    expect(SQL).toContain("public._session_uid()");
  });

  it("stays inside the company for a signed-in user, and covers every company from the editor", () => {
    expect(SQL).toContain("public.is_company_admin(cid)");
    expect(SQL).toContain("every_company := true");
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
});
