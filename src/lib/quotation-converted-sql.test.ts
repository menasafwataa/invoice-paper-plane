import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A quotation that became an invoice has to remember it. Without the link the «تحويل لفاتورة» button
 * stayed on the quotation, and a second tap made a second invoice for the same offer.
 */
const MIGRATIONS = resolve(process.cwd(), "supabase/migrations");
const FILE = "20261208070000_quotation_invoiced_once.sql";
const SQL = readFileSync(resolve(MIGRATIONS, FILE), "utf8");

describe("a quotation becomes one invoice", () => {
  it("adds the link once and safely", () => {
    expect(SQL).toContain("add column if not exists invoice_id uuid");
    expect(SQL).toContain("on delete set null");
  });

  it("is the newest word on the column", () => {
    const later = readdirSync(MIGRATIONS)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => f > FILE)
      .filter((f) => /quotations[\s\S]{0,80}invoice_id/.test(readFileSync(resolve(MIGRATIONS, f), "utf8")));
    expect(later).toEqual([]);
  });
});
