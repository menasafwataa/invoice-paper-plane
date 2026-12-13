import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Sales are net of returns (Mena, 13 Dec). The app counts them from the device documents; a phone
 * still on an older build reads the two figures from home_summary(), so the function has to answer
 * the same rule or the same day reads two different numbers on two phones.
 */
const DIR = resolve(process.cwd(), "supabase/migrations");

function newest(fn: string): string {
  const files = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort();
  for (let i = files.length - 1; i >= 0; i--) {
    const sql = readFileSync(resolve(DIR, files[i] ?? ""), "utf8");
    if (new RegExp(`create or replace function public\\.${fn}\\b`, "i").test(sql)) return sql;
  }
  throw new Error(`no migration defines ${fn}`);
}

describe("home_summary counts sales net of returns", () => {
  const sql = newest("home_summary");

  it("subtracts a sale return in both the day and the month", () => {
    const sums = sql.match(/CASE WHEN i\.invoice_type = 'sale_return' THEN -i\.total ELSE i\.total END/g) ?? [];
    expect(sums.length).toBeGreaterThanOrEqual(2);
  });

  it("looks at sale returns at all", () => {
    expect(sql).toMatch(/invoice_type IN \('cash_sale', 'credit_sale', 'sale_return'\)/);
  });
});
