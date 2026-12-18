import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * An invoice dated in the future disappears from every report and from the statement until that day
 * arrives, with nothing on screen saying why. Mena's rule (13 December 2026): today or earlier, by
 * the Cairo day. The migration before this one allowed `now() + interval '1 day'`, which let
 * tomorrow through.
 *
 * The migration edits the live definition instead of rewriting the function, so it can never put an
 * older body back over a newer one. These tests hold that shape.
 */
const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261213180000_invoice_date_not_future.sql"), "utf8");

describe("an invoice cannot be dated in the future", () => {
  it("swaps the old limit for the Cairo-day comparison", () => {
    expect(sql).toContain("v_when > now() + interval ''1 day''");
    expect(sql).toContain("(v_when at time zone ''Africa/Cairo'')::date > (now() at time zone ''Africa/Cairo'')::date");
    expect(sql).toContain("def := replace(def, v_old, v_new);");
  });

  it("covers both functions that write an invoice date", () => {
    expect(sql).toContain("public.save_invoice(jsonb,jsonb)");
    expect(sql).toContain("public.update_invoice(uuid,jsonb,jsonb)");
  });

  it("stops with an error instead of writing a body it does not recognise", () => {
    expect(sql).toContain("raise exception");
    expect(sql).not.toMatch(/create\s+or\s+replace\s+function/i);
  });

  it("reads the live definition, not a copy", () => {
    expect(sql).toContain("pg_get_functiondef(target::regprocedure)");
  });
});
