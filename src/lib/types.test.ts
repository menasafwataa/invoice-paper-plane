import { describe, expect, it } from "vitest";
import { formatStockQty, invoiceTypeLabel, isStopped, partyKindOf, type Invoice, type Product } from "./types";

const prod = (qty: number, o: Partial<Product> = {}): Product => ({
  id: "p1", name: "ملوخية", code: null, unit: "كيس", cost_price: 10, sale_price: 30, qty, min_qty: 0, created_at: "", ...o,
});
const carton = { unit2_name: "كرتونة", unit2_factor: 20, unit2_price: 600 };

describe("formatStockQty", () => {
  it("plain unit when there is no second unit", () => {
    expect(formatStockQty(prod(25))).toBe("25 كيس");
  });
  it("splits into cartons and bags", () => {
    expect(formatStockQty(prod(25, carton))).toBe("1 كرتونة و 5 كيس");
  });
  it("whole cartons only when nothing remains", () => {
    expect(formatStockQty(prod(40, carton))).toBe("2 كرتونة");
  });
  it("bags only when less than one carton", () => {
    expect(formatStockQty(prod(15, carton))).toBe("15 كيس");
  });
  it("plain quantity for zero or negative stock", () => {
    expect(formatStockQty(prod(0, carton))).toBe("0 كيس");
    expect(formatStockQty(prod(-5, carton))).toBe("-5 كيس");
  });
  it("keeps a fractional remainder", () => {
    expect(formatStockQty(prod(25.5, carton))).toBe("1 كرتونة و 5.5 كيس");
  });
  it("handles the inverted config (carton as base unit, bag factor 0.05)", () => {
    const inv = { unit: "كرتونة", unit2_name: "كيس", unit2_factor: 0.05, unit2_price: 30 };
    expect(formatStockQty(prod(54.5, inv))).toBe("54 كرتونة و 10 كيس");
    expect(formatStockQty(prod(55, inv))).toBe("55 كرتونة");
    expect(formatStockQty(prod(0.5, inv))).toBe("10 كيس");
    expect(formatStockQty(prod(1.25, inv))).toBe("1 كرتونة و 5 كيس");
  });
});

describe("invoiceTypeLabel", () => {
  const purchase = (paid: number) => ({ invoice_type: "purchase", total: 1440, paid_amount: paid }) as Invoice;
  it("calls a purchase paid in full نقدي", () => {
    expect(invoiceTypeLabel(purchase(1440))).toBe("فاتورة شراء نقدي");
  });
  it("calls a purchase with nothing paid آجل", () => {
    expect(invoiceTypeLabel(purchase(0))).toBe("فاتورة شراء آجل");
  });
  it("says when part of a purchase was paid", () => {
    expect(invoiceTypeLabel(purchase(400))).toBe("فاتورة شراء مدفوع منه");
  });
  it("leaves a sale as it was", () => {
    expect(invoiceTypeLabel({ invoice_type: "cash_sale", total: 50, paid_amount: 50 } as Invoice)).toBe("فاتورة نقدية");
  });
});

describe("isStopped", () => {
  it("an item with no stop date is still sold", () => {
    expect(isStopped(prod(5))).toBe(false);
    expect(isStopped(prod(5, { stopped_at: null }))).toBe(false);
  });
  it("an item with a stop date is stopped, whatever its stock", () => {
    expect(isStopped(prod(5, { stopped_at: "2026-12-07T01:00:00.000Z" }))).toBe(true);
  });
});

describe("the label on a purchase", () => {
  const purchase = (total: number, paid: number) =>
    ({ invoice_type: "purchase", total, paid_amount: paid } as unknown as Invoice);

  it("is نقدي only when it is paid exactly", () => {
    expect(invoiceTypeLabel(purchase(1440, 1440))).toBe("فاتورة شراء نقدي");
  });

  it("is مدفوعة, not نقدي, when it was paid above the total", () => {
    // Mena's case: 4,000 paid against 308.98. The excess is credit on the supplier's account, so
    // calling the invoice a cash purchase described something that did not happen.
    expect(invoiceTypeLabel(purchase(308.98, 4000))).toBe("فاتورة شراء مدفوعة");
  });

  it("still says آجل when nothing was paid, and مدفوع منه when part was", () => {
    expect(invoiceTypeLabel(purchase(1000, 0))).toBe("فاتورة شراء آجل");
    expect(invoiceTypeLabel(purchase(1000, 300))).toBe("فاتورة شراء مدفوع منه");
  });
});

describe("which list a statement reads", () => {
  it("reads both the singular and the plural spelling", () => {
    expect(partyKindOf("suppliers")).toBe("suppliers");
    expect(partyKindOf("supplier")).toBe("suppliers");
    expect(partyKindOf("customers")).toBe("customers");
    expect(partyKindOf("customer")).toBe("customers");
  });

  it("falls back to customers for anything else, as the screen always did", () => {
    expect(partyKindOf(undefined)).toBe("customers");
    expect(partyKindOf("")).toBe("customers");
  });
});
