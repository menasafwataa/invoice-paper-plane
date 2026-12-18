import { describe, expect, it } from "vitest";
import { customerOfInvoice, isSameCairoDay } from "./visits";
import { isLowStock } from "./types";

describe("customerOfInvoice", () => {
  it("counts only sales to a named customer", () => {
    expect(customerOfInvoice({ invoice_type: "cash_sale", party_id: "c1", party_name: "أحمد" })).toEqual({ id: "c1", name: "أحمد" });
    expect(customerOfInvoice({ invoice_type: "credit_sale", party_id: "c1", party_name: undefined as unknown as string })).toEqual({ id: "c1", name: "—" });
    expect(customerOfInvoice({ invoice_type: "purchase", party_id: "s1", party_name: "مورد" })).toBeNull();
    expect(customerOfInvoice({ invoice_type: "cash_sale", party_id: null as unknown as string, party_name: "" })).toBeNull();
  });
});

describe("isSameCairoDay", () => {
  it("compares Cairo calendar days, not 24 hours", () => {
    const now = new Date("2026-12-03T00:05:00+02:00");
    expect(isSameCairoDay(new Date("2026-12-03T23:59:00+02:00"), now)).toBe(true);
    expect(isSameCairoDay(new Date("2026-12-02T23:59:00+02:00"), now)).toBe(false);
  });

  it("reads the day in Cairo, not on the phone", () => {
    // 22:30 UTC on 2 December is already 00:30 on 3 December in Cairo.
    const late = new Date("2026-12-02T22:30:00Z");
    const early = new Date("2026-12-02T21:00:00Z"); // 23:00 Cairo on the 2nd
    expect(isSameCairoDay(late, new Date("2026-12-03T10:00:00+02:00"))).toBe(true);
    expect(isSameCairoDay(early, new Date("2026-12-03T10:00:00+02:00"))).toBe(false);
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
