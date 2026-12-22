import { describe, expect, it } from "vitest";
import { devicePartyBalances } from "./party-balances";
import type { Invoice, Payment } from "./types";

/**
 * **سند القبض لازم يتحرك في الرصيد** (٢٢ ديسمبر ٢٠٢٦، مينا: «سند القبض مش بيأثر على رصيد العميل»).
 *
 * عميل عليه ١٠٠٠، دفع ٣٠٠ بسند قبض → الرصيد ٧٠٠. ونفس الحكاية في الاتجاه التاني: مورد ليه ١٠٠٠،
 * سند صرف ٣٠٠ → ٧٠٠.
 */
const customer = { id: "c1", opening_balance: 0 } as never;
const supplier = { id: "s1", opening_balance: 0 } as never;

const sale = {
  id: "i1",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 0,
  party_id: "c1",
  created_at: "2026-12-20T10:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

const purchase = {
  id: "i2",
  invoice_type: "purchase",
  total: 1000,
  paid_amount: 0,
  party_id: "s1",
  created_at: "2026-12-20T10:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

const receipt = {
  id: "p1",
  party_type: "customer",
  party_id: "c1",
  amount: 300,
  direction: "in",
  created_at: "2026-12-21T10:00:00Z",
} as unknown as Payment;

const paymentOut = {
  id: "p2",
  party_type: "supplier",
  party_id: "s1",
  amount: 300,
  direction: "out",
  created_at: "2026-12-21T10:00:00Z",
} as unknown as Payment;

describe("سند القبض وسند الصرف في الرصيد", () => {
  it("عميل عليه ١٠٠٠ وسند قبض ٣٠٠ → ٧٠٠", () => {
    const map = devicePartyBalances({ customers: [customer], suppliers: [], invoices: [sale], payments: [receipt] });
    expect(map.get("customer:c1")).toBe(700);
  });

  it("مورد ليه ١٠٠٠ وسند صرف ٣٠٠ → ٧٠٠", () => {
    const map = devicePartyBalances({ customers: [], suppliers: [supplier], invoices: [purchase], payments: [paymentOut] });
    expect(map.get("supplier:s1")).toBe(700);
  });

  it("بدون السند الرصيد يفضل ١٠٠٠ — يعني السند هو اللي بيحرّكه", () => {
    const map = devicePartyBalances({ customers: [customer], suppliers: [], invoices: [sale], payments: [] });
    expect(map.get("customer:c1")).toBe(1000);
  });

  it("سند بقبض باتجاه مقلوب بيزوّد الرصيد بدل ما ينقّصه (ما ينفعش يتعدّى)", () => {
    const wrong = { ...receipt, direction: "out" } as unknown as Payment;
    const map = devicePartyBalances({ customers: [customer], suppliers: [], invoices: [sale], payments: [wrong] });
    expect(map.get("customer:c1")).toBe(1300);
  });
});
