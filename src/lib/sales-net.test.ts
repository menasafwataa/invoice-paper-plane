import { describe, expect, it } from "vitest";
import { buildReport, salesInMonth, salesOnDay } from "./accounting";
import { cairoDay, cairoMonth } from "./cairo-time";
import type { Invoice } from "./types";

/**
 * Mena's definition (13 Dec): «الصافي بعد المرتجعات» — one number for sales everywhere.
 *
 * Before this, the home screen counted the gross, the sales card netted the returns, and the team card
 * netted the month but not the day. Same shop, same day, three different answers.
 */
const WHEN = "2026-12-13T10:00:00+02:00";
const DAY = cairoDay(WHEN);
const MONTH = cairoMonth(WHEN);

const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: over.id ?? Math.random().toString(36).slice(2),
    invoice_type: "cash_sale",
    total: 0,
    paid_amount: 0,
    created_at: WHEN,
    created_by: "rep-1",
    ...over,
  }) as Invoice;

const INVOICES: Invoice[] = [
  inv({ id: "s1", invoice_type: "cash_sale", total: 10000, paid_amount: 10000 }),
  inv({ id: "s2", invoice_type: "credit_sale", total: 5000, paid_amount: 0 }),
  // A return against the credit sale: it takes 2,000 back out of the day's sales.
  inv({ id: "r1", invoice_type: "sale_return", total: 2000, ref_invoice_id: "s2" }),
  // Neither of these is a sale.
  inv({ id: "p1", invoice_type: "purchase", total: 7000 }),
  inv({ id: "p2", invoice_type: "purchase_return", total: 1000 }),
];

const NET = 13000;

describe("sales are net of returns, everywhere", () => {
  it("the home screen's day and month agree", () => {
    expect(salesOnDay(INVOICES, DAY)).toBe(NET);
    expect(salesInMonth(INVOICES, MONTH)).toBe(NET);
  });

  it("the reports sales card agrees", () => {
    const r = buildReport(INVOICES, [], [], "all", new Date(`${WHEN}`));
    expect(r.sales - r.returns).toBe(NET);
  });

  it("the team card agrees, for the rep and for the shop", () => {
    expect(salesOnDay(INVOICES, DAY, "rep-1")).toBe(NET);
    expect(salesInMonth(INVOICES, MONTH, "rep-1")).toBe(NET);
    // A rep with nothing of his own reads zero, not the shop's number.
    expect(salesOnDay(INVOICES, DAY, "rep-2")).toBe(0);
  });

  it("a day whose only document is a return reads negative, not zero", () => {
    const onlyReturn = [inv({ id: "r2", invoice_type: "sale_return", total: 500 })];
    expect(salesOnDay(onlyReturn, DAY)).toBe(-500);
  });
});
