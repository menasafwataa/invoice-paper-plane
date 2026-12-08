import { describe, expect, it } from "vitest";
import { openingPrice, orderPrice } from "./pricing";

describe("the price a line opens on", () => {
  it("takes the list price first", () => {
    expect(openingPrice({ listPrice: 120, lastPaid: 100, itemPrice: 150 })).toBe(120);
  });

  it("falls back to what this customer last paid when the list has nothing", () => {
    expect(openingPrice({ listPrice: 0, lastPaid: 100, itemPrice: 150 })).toBe(100);
    expect(openingPrice({ listPrice: null, lastPaid: 100, itemPrice: 150 })).toBe(100);
  });

  it("falls back to the item's own price when there is neither", () => {
    expect(openingPrice({ listPrice: 0, lastPaid: 0, itemPrice: 150 })).toBe(150);
    expect(openingPrice({})).toBe(0);
  });

  it("never reads a zero as a free item", () => {
    expect(openingPrice({ listPrice: 0, itemPrice: 150 })).toBe(150);
    expect(openingPrice({ listPrice: -5, lastPaid: 0, itemPrice: 80 })).toBe(80);
  });
});

describe("an order line follows the invoice's chain", () => {
  it("quotes the list price, then the last paid price, then the sale price", () => {
    expect(orderPrice({ listPrice: 120, lastPaid: 100, salePrice: 150 })).toBe(120);
    expect(orderPrice({ listPrice: 0, lastPaid: 100, salePrice: 150 })).toBe(100);
    expect(orderPrice({ listPrice: 0, lastPaid: 0, salePrice: 150 })).toBe(150);
  });

  it("is what the order screen actually calls, with the customer's list loaded", async () => {
    const fs = await import("node:fs/promises");
    const source = await fs.readFile("src/routes/_authenticated/new-order.tsx", "utf8");
    expect(source).toContain("orderPrice({");
    expect(source).toContain("priceListPricesForQuery");
    expect(source).not.toContain("lastPrices.get(p.id) ?? (Number(p.sale_price)");
  });
});
