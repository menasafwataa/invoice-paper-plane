import { describe, expect, it } from "vitest";
import { formatStockQty, type Product } from "./types";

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
