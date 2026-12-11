import { describe, expect, it } from "vitest";
import { balanceDisagreements, devicePartyBalances, missingDocumentCount } from "./party-balances";

const docs = (extra = {}) => ({
  customers: [{ id: "c1", opening_balance: 0 }, { id: "c2", opening_balance: 500 }],
  suppliers: [{ id: "s1", opening_balance: 0 }],
  invoices: [
    { invoice_type: "credit_sale" as const, total: 1000, paid_amount: 0, party_id: "c1" },
    { invoice_type: "credit_sale" as const, total: 2000, paid_amount: 0, party_id: "c2" },
    { invoice_type: "purchase" as const, total: 700, paid_amount: 0, party_id: "s1" },
  ],
  payments: [],
  ...extra,
});

const openingOf = (t: "customer" | "supplier", id: string) =>
  ({ c1: 0, c2: 500, s1: 0 } as Record<string, number>)[id] ?? 0;

describe("how many documents the phone is short", () => {
  it("counts the difference in both lists", () => {
    expect(missingDocumentCount({ invoices: 9300, payments: 3300 }, 9290, 3295)).toBe(15);
  });
  it("is zero when the lists are complete", () => {
    expect(missingDocumentCount({ invoices: 9300, payments: 3300 }, 9300, 3300)).toBe(0);
  });
  it("is zero when the server never said, because unknown is not a number", () => {
    expect(missingDocumentCount(null, 10, 10)).toBe(0);
  });
});

describe("the device figure against the server row", () => {
  it("names the party the two disagree about, so the screen can say how many are short", () => {
    const device = devicePartyBalances(docs());
    const serverRows = [
      { party_type: "customer", party_id: "c1", balance: 2534 },
      { party_type: "customer", party_id: "c2", balance: 2500 },
      { party_type: "supplier", party_id: "s1", balance: 700 },
    ];
    expect(balanceDisagreements(device, serverRows).map((d) => d.partyId)).toEqual(["c1"]);
  });
});
