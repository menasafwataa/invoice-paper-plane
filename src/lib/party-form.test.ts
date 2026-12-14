import { describe, expect, it } from "vitest";
import { partyHasFoldedData } from "./party-form";

/** A new customer is a name. A customer with details opens with those details showing. */
describe("the customer form, folded", () => {
  it("stays folded for a party with nothing but a name", () => {
    expect(partyHasFoldedData({ code: "", phone: "", address: "", opening_balance: 0, credit_limit: 0, price_list_id: "" })).toBe(false);
  });

  it("opens when there is a phone number", () => {
    expect(partyHasFoldedData({ phone: "010" })).toBe(true);
  });

  it("opens when there is an opening balance", () => {
    expect(partyHasFoldedData({ opening_balance: 250 })).toBe(true);
  });

  it("opens when there is a credit limit", () => {
    expect(partyHasFoldedData({ credit_limit: 5000 })).toBe(true);
  });

  it("opens when the party has its own price list", () => {
    expect(partyHasFoldedData({ price_list_id: "pl-1" })).toBe(true);
  });
});
