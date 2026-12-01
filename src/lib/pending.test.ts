import { describe, expect, it } from "vitest";
import { applyPendingStock, pendingAsInvoices } from "./pending";
import { partyBalance } from "./accounting";
import type { QueuedInvoice } from "./offline-queue";
import type { Product } from "./types";

const q = (type: string, total: number, paid: number, qty: number): QueuedInvoice =>
  ({
    localId: "L1",
    createdAt: 1700000000000,
    attempts: 0,
    invoice: { invoice_type: type, party_id: "c1", party_name: "عميل", subtotal: total, discount: 0, total, paid_amount: paid, notes: null },
    items: [{ product_id: "p1", product_name: "صنف", qty, price: total / qty, unit: "قطعة", unit_factor: 1 }],
  }) as unknown as QueuedInvoice;

describe("pending invoices overlay", () => {
  it("shows queued entries as unnumbered pending invoices", () => {
    const [p] = pendingAsInvoices([q("credit_sale", 100, 0, 2)]);
    expect(p?.number).toBeNull();
    expect(p?.pending).toBe(true);
    expect(p?.id).toBe("L1");
  });
  it("counts a pending credit sale in the customer balance", () => {
    const pending = pendingAsInvoices([q("credit_sale", 100, 30, 2)]);
    expect(partyBalance("c1", 0, pending, [], "customer")).toBe(70);
  });
  it("cash sale counts as fully paid", () => {
    const pending = pendingAsInvoices([q("cash_sale", 100, 0, 2)]);
    expect(partyBalance("c1", 0, pending, [], "customer")).toBe(0);
  });
  it("counts the extra payment against the old balance", () => {
    const e = { ...q("credit_sale", 115, 115, 1), extraPayment: { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 270, notes: null } };
    expect(partyBalance("c1", 400, pendingAsInvoices([e]), [], "customer")).toBe(130);
    expect(pendingAsInvoices([{ ...e, invoiceSent: true }])).toHaveLength(0);
  });
  it("lowers stock for sales and raises it for purchases", () => {
    const products = [{ id: "p1", qty: 10 }, { id: "p2", qty: 5 }] as unknown as Product[];
    expect(applyPendingStock(products, pendingAsInvoices([q("cash_sale", 100, 100, 3)])).map((p) => p.qty)).toEqual([7, 5]);
    expect(applyPendingStock(products, pendingAsInvoices([q("purchase", 100, 100, 3)])).map((p) => p.qty)).toEqual([13, 5]);
  });
});
