import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Mena's decision (13 December 2026): sales are net of returns, everywhere. The app computes the two
 * home numbers from the device's own documents, but an older APK still reads them from home_summary,
 * so the function has to agree or two phones show two numbers for the same day.
 *
 * The migration edits the live definition instead of writing a whole new body over it: the function
 * on the database may be newer than the copy in this repository, and overwriting it would quietly
 * undo that work.
 */
const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261212170000_home_summary_net.sql"), "utf8");

describe("home_summary reports net sales", () => {
  it("subtracts a sale return instead of adding it", () => {
    // The statement lives inside a SQL string literal, so a quote is doubled in the file.
    const net = "coalesce(sum(CASE WHEN i.invoice_type = ''sale_return'' THEN -i.total ELSE i.total END), 0)";
    expect(sql.split(net).length - 1).toBe(2); // today and this month
  });

  it("counts sale returns in the same day and month", () => {
    expect(sql).toContain("IN (''cash_sale'', ''credit_sale'', ''sale_return'')");
  });

  it("edits the live definition and refuses a body it does not recognise", () => {
    expect(sql).toContain("pg_get_functiondef('public.home_summary()'::regprocedure)");
    expect(sql).not.toMatch(/create\s+or\s+replace\s+function/i);
    expect(sql).toContain("raise exception");
  });
});
