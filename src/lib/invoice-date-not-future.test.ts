import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * An invoice dated in the future disappears from every report and from the statement until that day
 * arrives, with nothing on screen saying why. Mena's rule (13 December 2026): today or earlier, by
 * the Cairo day. The migration before this one allowed `now() + interval '1 day'`, which let
 * tomorrow through.
 */
const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261213180000_invoice_date_not_future.sql"), "utf8");

describe("an invoice cannot be dated in the future", () => {
  it("compares the Cairo day of the date with the Cairo day of today", () => {
    const check = "(v_when at time zone 'Africa/Cairo')::date > (now() at time zone 'Africa/Cairo')::date";
    // once in save_invoice, once in update_invoice
    expect(sql.split(check).length - 1).toBe(2);
  });

  it("no longer allows tomorrow", () => {
    // The old limit is only mentioned in the comments that explain why it went; no statement uses it.
    const statements = sql
      .split("\n")
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(statements).not.toContain("interval '1 day'");
  });

  it("keeps both functions callable by the app only", () => {
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.save_invoice(jsonb, jsonb) TO authenticated;");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.update_invoice(uuid, jsonb, jsonb) TO authenticated;");
  });
});
