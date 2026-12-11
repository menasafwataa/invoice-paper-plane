import { describe, expect, it } from "vitest";
import {
  balanceDisagreements,
  balanceKey,
  devicePartyBalances,
  missingDocumentCount,
  serverFirstBalances,
} from "./party-balances";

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

describe("the number the screens print", () => {
  it("takes the server row when the phone is missing documents", () => {
    // The phone never downloaded c1's second invoice: 1,000 here, 2,534 in the database.
    const device = devicePartyBalances(docs());
    const serverRows = [
      { party_type: "customer", party_id: "c1", balance: 2534 },
      { party_type: "customer", party_id: "c2", balance: 2500 },
      { party_type: "supplier", party_id: "s1", balance: 700 },
    ];
    const shown = serverFirstBalances(device, serverRows, openingOf, true);
    expect(shown.get(balanceKey("customer", "c1"))).toBe(2534);
    // The one party both agree about is unchanged.
    expect(shown.get(balanceKey("supplier", "s1"))).toBe(700);
  });

  it("adds the opening balance once when the database has no party_balances_full yet", () => {
    const device = devicePartyBalances(docs());
    // party_balances() answers without the opening balance: c2 is 2,000 of movement only.
    const shown = serverFirstBalances(
      device,
      [{ party_type: "customer", party_id: "c2", balance: 2000 }],
      openingOf,
      false,
    );
    expect(shown.get(balanceKey("customer", "c2"))).toBe(2500);
  });

  it("keeps a party the server did not list, so a new account on the phone still has a figure", () => {
    const device = new Map([[balanceKey("customer", "new"), 300]]);
    const shown = serverFirstBalances(device, [], openingOf, true);
    expect(shown.get(balanceKey("customer", "new"))).toBe(300);
  });

  it("shows the server figure for every party it disagreed about, and the total stops being short", () => {
    const device = devicePartyBalances(docs());
    const serverRows = [
      { party_type: "customer", party_id: "c1", balance: 2534 },
      { party_type: "customer", party_id: "c2", balance: 2500 },
      { party_type: "supplier", party_id: "s1", balance: 700 },
    ];
    const disagreements = balanceDisagreements(device, serverRows);
    expect(disagreements.map((d) => d.partyId)).toEqual(["c1"]);
    const shown = serverFirstBalances(device, serverRows, openingOf, true);
    const total = [...shown.entries()]
      .filter(([k]) => k.startsWith("customer:"))
      .reduce((sum, [, v]) => sum + v, 0);
    expect(total).toBe(5034);
  });
});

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
