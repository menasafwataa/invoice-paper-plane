import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { missingFillFunction } from "./cost-backfill";
import { lineCost, lineHasCost } from "./accounting";
import type { InvoiceItem } from "./types";

/**
 * The one-time fill from the item card, checked where it can silently break the frozen-history rule:
 * on the SQL itself, and on the one function every profit figure goes through.
 */

const SQL = readFileSync(join(process.cwd(), "supabase/migrations/20261207090000_line_cost_item_fallback.sql"), "utf8");

describe("the fill function", () => {
  it("still takes the purchase invoice first", () => {
    // Pass one: the line is filled from a purchase dated before the sale.
    expect(SQL).toMatch(/pi\.created_at < si\.created_at/);
  });

  it("uses the item card only where there is no purchase behind the line", () => {
    expect(SQL).toContain("pr.cost_price");
    expect(SQL).toMatch(/not exists \(/);
  });

  it("never touches a line that already carries a cost", () => {
    const guards = SQL.match(/coalesce\(ii\.unit_cost, 0\) = 0/g) ?? [];
    // The first pass, the second pass, and the count of what is left.
    expect(guards.length).toBeGreaterThanOrEqual(3);
  });

  it("writes the cost onto the line, so the line is frozen from then on", () => {
    expect(SQL).toMatch(/update public\.invoice_items ii\s+set unit_cost =/);
    expect(SQL).not.toMatch(/update public\.products/);
  });

  it("says out loud that it is a deliberate exception to the frozen-history rule", () => {
    expect(SQL).toContain("استثناء مقصود");
  });
});

describe("a line's cost", () => {
  it("is read from the line alone, never from the item's price today", () => {
    const line = { qty: 2, total: 200, unit_cost: 60, unit_factor: 1 } as InvoiceItem;
    expect(lineCost(line)).toBe(60);
    // The same line with no stored cost stays uncosted: nothing fills it in here.
    expect(lineHasCost({ ...line, unit_cost: 0 } as InvoiceItem)).toBe(false);
    expect(lineCost({ ...line, unit_cost: 0 } as InvoiceItem)).toBe(0);
  });
});

describe("a database without the function", () => {
  it("is reported as missing, not as a connection problem", () => {
    expect(missingFillFunction(new Error("Could not find the function public.fill_missing_line_costs_batch(p_limit) in the schema cache"))).toBe(true);
    expect(missingFillFunction(new Error('function public.fill_missing_line_costs_batch(integer) does not exist'))).toBe(true);
    expect(missingFillFunction(new Error("Failed to fetch"))).toBe(false);
    expect(missingFillFunction(new Error("canceling statement due to statement timeout"))).toBe(false);
  });
});
