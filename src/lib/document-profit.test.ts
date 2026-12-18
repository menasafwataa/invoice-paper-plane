import { describe, expect, it } from "vitest";
import { buildReport, documentProfit } from "./accounting";
import type { Invoice } from "./types";

const line = (total: number, qty: number, unit_cost: number | null) => ({ product_name: "x", qty, price: total / qty, total, unit_cost, unit_factor: 1 }) as never;
const inv = (o: Record<string, unknown>) => ({ id: "i1", invoice_type: "credit_sale", created_at: new Date().toISOString(), total: 0, subtotal: 0, discount: 0, extra_total: 0, invoice_items: [], ...o }) as unknown as Invoice;

describe("documentProfit", () => {
  it("shares the invoice discount by line value and matches the report", () => {
    const sale = inv({ discount: 100, invoice_items: [line(600, 6, 50), line(400, 4, 60)] });
    const p = documentProfit(sale);
    expect(p.total).toBe(600 - 300 + 400 - 240 - 100);
    expect(p.lines.reduce((s, l) => s + l.profit, 0)).toBe(p.total);
    expect(buildReport([sale], [], [], "all").grossProfit).toBe(p.total);
  });
  it("a line with no cost takes its discount share out with it", () => {
    const sale = inv({ discount: 100, invoice_items: [line(600, 6, 50), line(400, 4, null)] });
    const p = documentProfit(sale);
    expect(p.total).toBe(600 - 300 - 60);
    expect(p.uncostedLines).toBe(1);
  });
  it("a return takes back the profit and earns back the discount share", () => {
    const sale = inv({ id: "s", discount: 100, invoice_items: [line(600, 6, 50), line(400, 4, 60)] });
    const ret = inv({ id: "r", invoice_type: "sale_return", ref_invoice_id: "s", invoice_items: [line(500, 5, 50)] });
    const p = documentProfit(ret, sale);
    expect(p.total).toBe(-(500 - 250) + 50);
    expect(buildReport([sale, ret], [], [], "all").grossProfit).toBe(documentProfit(sale).total + p.total);
  });

  it("an invoice with no lines is left out of the profit and counted, not charged for its discount", () => {
    // Imported from the old program: a total and a discount, no lines to weigh a cost against.
    const imported = inv({ invoice_items: [], subtotal: 1000, discount: 100, total: 900 });
    const p = documentProfit(imported);
    expect(p.total).toBe(0);
    expect(p.uncostedLines).toBe(1);
    expect(p.uncostedSales).toBe(900);
    // The report keeps the sale and its discount in the totals, and adds nothing to the profit.
    const r = buildReport([imported], [], [], "all");
    expect(r.sales).toBe(900);
    expect(r.discounts).toBe(100);
    expect(r.grossProfit).toBe(0);
    expect(r.uncostedSales).toBe(900);
  });
});
