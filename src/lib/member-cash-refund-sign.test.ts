import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * "Cash the rep is holding" (member_cash, the collected column) was counting a voucher in the
 * opposite direction as money coming in. A voucher in the party's normal direction carries
 * balance_effect = -amount, so both formulas agree there; a refund carries +amount, so summing
 * `amount` added it back instead of taking it out. On Mena's company that read 2,118,685.50 when the
 * right number was 2,104,621.50 (13 December 2026). The app has always used the signed effect
 * (src/lib/accounting.ts, voucherEffect), so the server has to as well.
 *
 * The migration edits the live definition rather than writing a whole body over it: member_cash was
 * redefined by a later migration from an older copy once already, and that is exactly what put the
 * wrong expression there.
 */
const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261213193000_member_cash_refund_sign.sql"), "utf8");

describe("member_cash counts a refund against the cash", () => {
  it("swaps the unsigned sum for the signed effect", () => {
    expect(sql).toContain("'sum(coalesce(p.amount, 0))'");
    expect(sql).toContain("'sum(-coalesce(p.balance_effect, 0))'");
    expect(sql).toContain("def := replace(def, v_old, v_new);");
  });

  it("edits the live definition and stops instead of overwriting an unknown one", () => {
    expect(sql).toContain("pg_get_functiondef('public.member_cash(date)'::regprocedure)");
    expect(sql).not.toMatch(/create\s+or\s+replace\s+function/i);
    expect(sql).toContain("raise exception");
  });

  it("is safe to run twice", () => {
    expect(sql).toContain("if position(v_new in def) > 0 then");
  });
});
