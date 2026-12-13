import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sales are net of returns (Mena, 13 Dec). The app counts them from the device documents; a phone
 * still on an older build reads the two figures from home_summary(), so the function has to answer
 * the same rule or the same day reads two different numbers on two phones.
 *
 * A migration can reach that rule in two ways: it writes the whole function, or it reads the live
 * definition with pg_get_functiondef and changes the two sums (the newer, safer way — the function on
 * the database may be ahead of this repository). The newest migration that touches home_summary is
 * the one that decides, whatever shape it uses, so the statements are read with SQL's doubled quotes
 * collapsed back to single ones before they are checked.
 */
const DIR = resolve(process.cwd(), "supabase/migrations");

function newest(): string {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const sql = readFileSync(resolve(DIR, files[i] ?? ""), "utf8");
    const defines = /create\s+or\s+replace\s+function\s+public\.home_summary\b/i.test(sql);
    const edits = /pg_get_functiondef\(\s*'public\.home_summary\(\)'/i.test(sql);
    if (defines || edits) return sql.replace(/''/g, "'");
  }
  throw new Error("no migration touches home_summary");
}

describe("home_summary counts sales net of returns", () => {
  const sql = newest();

  it("subtracts a sale return in both the day and the month", () => {
    const sums = sql.match(/CASE WHEN i\.invoice_type = 'sale_return' THEN -i\.total ELSE i\.total END/g) ?? [];
    expect(sums.length).toBeGreaterThanOrEqual(2);
  });

  it("looks at sale returns at all", () => {
    expect(sql).toMatch(/invoice_type IN \('cash_sale', 'credit_sale', 'sale_return'\)/);
  });
});
