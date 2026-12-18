import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The date the screen shows on an invoice has to be the date the database stores, because every
 * day and month report, the visits screen, the statement order and the aging buckets all read it.
 * The screen has always sent it; save_invoice ignored it and wrote now().
 *
 * This reads the migration as text: it is the file that ships as a .txt for the SQL editor, so what
 * is checked here is what he actually runs.
 */
const FILE = "20261208030000_invoice_keeps_its_date.sql";
const SQL = readFileSync(resolve(process.cwd(), "supabase/migrations", FILE), "utf8");
const MIGRATIONS = readdirSync(resolve(process.cwd(), "supabase/migrations")).filter((f) => f.endsWith(".sql")).sort();

describe("an invoice keeps the date it was given", () => {
  it("writes the invoice's own day instead of now()", () => {
    expect(SQL).toContain("p_invoice->>'created_at'");
    expect(SQL).toMatch(/INSERT INTO public\.invoices \([^)]*created_at\)/s);
    expect(SQL).toMatch(/stock_applied, ref_invoice_id, created_at\)/);
    expect(SQL).toMatch(/true, v_ref, v_when\)/);
  });

  it("refuses a date in the future, which would hide the invoice from every report", () => {
    expect(SQL).toMatch(/v_when > now\(\) \+ interval '1 day'/);
    expect(SQL).toContain("THEN v_when := now();");
  });

  it("is carried by every later definition of save_invoice", () => {
    // The function can only be changed by redefining it whole, so a later migration has to bring this
    // rule with it — otherwise the fix it carries silently undoes the date.
    const later = MIGRATIONS.filter((f) => f > FILE).filter((f) => /CREATE OR REPLACE FUNCTION public\.save_invoice\(/i.test(readFileSync(resolve(process.cwd(), "supabase/migrations", f), "utf8")));
    for (const f of later) {
      const sql = readFileSync(resolve(process.cwd(), "supabase/migrations", f), "utf8");
      expect(sql, f).toContain("p_invoice->>'created_at'");
      expect(sql, f).toMatch(/v_when > now\(\) \+ interval '1 day'/);
    }
  });
});
