import { describe, expect, it } from "vitest";
import { balanceDisagreements, devicePartyBalances } from "./party-balances";

const customer = (id: string, opening = 0) => ({ id, opening_balance: opening });
const supplier = (id: string, opening = 0) => ({ id, opening_balance: opening });

describe("every party balance computed on the device", () => {
  it("reads the documents, not the server's stored row", () => {
    // The case from his own screens: عطا's list row said 2,326 while his statement said 1. The
    // documents say 1, so 1 is the number both screens must show.
    const device = devicePartyBalances({
      customers: [customer("ata", 0)],
      suppliers: [],
      invoices: [{ party_id: "ata", invoice_type: "credit_sale", total: 1000, paid_amount: 999 }],
      payments: [],
    });
    expect(device.get("customer:ata")).toBe(1);
    const disagreements = balanceDisagreements(device, [{ party_type: "customer", party_id: "ata", balance: 2326 }]);
    expect(disagreements).toHaveLength(1);
    expect(disagreements[0]).toMatchObject({ device: 1, server: 2326, difference: -2325 });
  });

  it("adds the opening balance, the five invoice types, and vouchers by direction", () => {
    const device = devicePartyBalances({
      customers: [customer("c1", 500)],
      suppliers: [supplier("s1", 200)],
      invoices: [
        { party_id: "c1", invoice_type: "credit_sale", total: 1000, paid_amount: 400 },
        { party_id: "c1", invoice_type: "sale_return", total: 100, paid_amount: 0 },
        { party_id: "s1", invoice_type: "purchase", total: 700, paid_amount: 200 },
        { party_id: "s1", invoice_type: "purchase_return", total: 50, paid_amount: 0 },
      ],
      payments: [
        { party_type: "customer", party_id: "c1", direction: "in", amount: 300 },
        { party_type: "supplier", party_id: "s1", direction: "out", amount: 100 },
      ],
    });
    // 500 + (1000-400) - 100 - 300 = 700
    expect(device.get("customer:c1")).toBe(700);
    // 200 + (700-200) - 50 - 100 = 550
    expect(device.get("supplier:s1")).toBe(550);
  });

  it("keeps a party with no movement as a zero row, like the database does", () => {
    const device = devicePartyBalances({ customers: [customer("c1", 0)], suppliers: [], invoices: [], payments: [] });
    expect(device.get("customer:c1")).toBe(0);
  });

  it("ignores documents with no party", () => {
    const device = devicePartyBalances({
      customers: [customer("c1")],
      suppliers: [],
      invoices: [{ party_id: null, invoice_type: "credit_sale", total: 900, paid_amount: 0 }],
      payments: [{ party_type: "customer", party_id: null, direction: "in", amount: 100 }],
    });
    expect([...device.keys()]).toEqual(["customer:c1"]);
  });

  it("says nothing when the server agrees", () => {
    const device = new Map([["customer:c1", 300]]);
    expect(balanceDisagreements(device, [{ party_type: "customer", party_id: "c1", balance: 300 }])).toEqual([]);
  });

  it("flags a party the server does not list at all", () => {
    const device = new Map([["customer:c9", 42]]);
    const found = balanceDisagreements(device, []);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ partyId: "c9", device: 42, server: 0 });
  });

  it("puts the biggest gap first", () => {
    const device = new Map([
      ["customer:a", 10],
      ["customer:b", 2000],
    ]);
    const found = balanceDisagreements(device, [
      { party_type: "customer", party_id: "a", balance: 0 },
      { party_type: "customer", party_id: "b", balance: 0 },
    ]);
    expect(found.map((d) => d.partyId)).toEqual(["b", "a"]);
  });
});
