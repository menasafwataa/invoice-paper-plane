import { describe, expect, it } from "vitest";
import { unchangedProduct, type ProductPayload } from "./product-form";

/**
 * «حفظ» on a form nobody touched put a write in the queue - the phone said there was work to send
 * when nothing had changed.
 */
const payload: ProductPayload = {
  name: "صنف 1",
  code: null,
  unit: "قطعة",
  cost_price: 50,
  sale_price: 100,
  qty: 10,
  min_qty: 1,
  unit2_name: null,
  unit2_factor: null,
  unit2_price: null,
  category_id: null,
};

const row = {
  name: "صنف 1",
  code: null,
  unit: "قطعة",
  cost_price: "50",
  sale_price: "100",
  qty: "10",
  min_qty: "1",
  unit2_name: null,
  unit2_factor: null,
  unit2_price: null,
  category_id: null,
};

describe("an untouched product form", () => {
  it("is recognised as unchanged even when the row stores numbers as text", () => {
    expect(unchangedProduct(row, payload)).toBe(true);
  });

  it("is a real change when a price moves", () => {
    expect(unchangedProduct(row, { ...payload, sale_price: 120 })).toBe(false);
  });

  it("is a real change when the quantity moves", () => {
    expect(unchangedProduct(row, { ...payload, qty: 9 })).toBe(false);
  });

  it("is a real change when a field goes from empty to filled", () => {
    expect(unchangedProduct(row, { ...payload, code: "C1" })).toBe(false);
  });
});
