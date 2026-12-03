import { describe, expect, it } from "vitest";
import { customerOfInvoice, isSameLocalDay } from "./visits";
import { isLowStock } from "./types";

describe("customerOfInvoice", () => {
  it("counts only sales to a named customer", () => {
    expect(customerOfInvoice({ invoice_type: "cash_sale", party_id: "c1", party_name: "أحمد" })).toEqual({ id: "c1", name: "أحمد" });
    expect(customerOfInvoice({ invoice_type: "credit_sale", party_id: "c1", party_name: undefined as unknown as string })).toEqual({ id: "c1", name: "—" });
    expect(customerOfInvoice({ invoice_type: "purchase", party_id: "s1", party_name: "مورد" })).toBeNull();
    expect(customerOfInvoice({ invoice_type: "cash_sale", party_id: null as unknown as string, party_name: "" })).toBeNull();
  });
});

describe("isSameLocalDay", () => {
  it("compares calendar days, not 24 hours", () => {
    const now = new Date(2026, 11, 3, 0, 5);
    expect(isSameLocalDay(new Date(2026, 11, 3, 23, 59), now)).toBe(true);
    expect(isSameLocalDay(new Date(2026, 11, 2, 23, 59), now)).toBe(false);
  });
});

describe("isLowStock", () => {
  it("ignores items that were never stocked", () => {
    expect(isLowStock({ qty: 0, min_qty: 0, cost_price: 0 })).toBe(false);
    expect(isLowStock({ qty: 0, min_qty: 5, cost_price: 10 })).toBe(true);
    expect(isLowStock({ qty: 3, min_qty: 5, cost_price: 0 })).toBe(true);
    expect(isLowStock({ qty: 9, min_qty: 5, cost_price: 10 })).toBe(false);
  });
});
