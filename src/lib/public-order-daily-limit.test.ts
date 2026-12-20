import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * The public order link is open to anyone holding it, and nothing else stands at that door. Mena
 * asked on 13 December 2026 for a simple daily cap so the link cannot be used to flood his orders.
 * The cap counts only orders that came from the link (source = 'public'), by the Cairo day, so a
 * normal day of rep orders is never counted against a customer.
 */
const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261213190000_public_order_daily_limit.sql"), "utf8");
const page = readFileSync(resolve(process.cwd(), "src/routes/order.$token.tsx"), "utf8");

describe("the public order link has a daily cap", () => {
  it("counts the day's public orders and stops at twenty", () => {
    expect(sql).toContain("IF v_today >= 20 THEN");
    expect(sql).toContain("o.source = 'public'");
  });

  it("counts the Cairo day, not the server's day", () => {
    expect(sql).toContain("(o.created_at at time zone 'Africa/Cairo')::date = (now() at time zone 'Africa/Cairo')::date");
  });

  it("stamps the order as coming from the link", () => {
    expect(sql).toContain("'items, status, notes, source)'");
    expect(sql).toContain("'public'");
    expect(sql).toContain("add column if not exists source text not null default 'app'");
  });

  it("anchors on the value itself, not on how many parens close the line", () => {
    // The first version matched `nullif(btrim(p_note), ''));` with a fixed number of closing parens
    // and missed the live line. The anchor now stops before the parens.
    expect(sql).toContain("nullif(btrim(p_note), ''");
    expect(stripComments(sql)).not.toContain("nullif(btrim(p_note), ''));");
  });

  it("edits the live definition and refuses to write a body it does not recognise", () => {
    expect(sql).toContain("pg_get_functiondef('public.public_submit_order(uuid,text,text,text,jsonb)'::regprocedure)");
    expect(sql).not.toMatch(/create\s+or\s+replace\s+function/i);
    expect(sql).toContain("raise exception");
  });

  it("tells the customer the limit is what stopped them, not a generic failure", () => {
    expect(page).toContain('res.reason === "limit"');
    expect(page).toContain("الطلبات النهاردة وصلت الحد");
  });
});
