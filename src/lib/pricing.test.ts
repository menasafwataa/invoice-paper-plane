import { describe, expect, it } from "vitest";
import { openingPrice } from "./pricing";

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
