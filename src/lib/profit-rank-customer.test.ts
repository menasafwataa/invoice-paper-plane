import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/license", () => ({ featureUnlocked: () => true }));
import { profitRankingByCustomer } from "./profit-rank";
import type { Invoice, Product } from "./types";

const prod = { id: "p1", name: "صنف", cost_price: 100, qty: 100, unit: "قطعة" } as unknown as Product;
const now = new Date("2026-12-18T12:00:00+02:00");
const sale = (o: Partial<Invoice>): Invoice => ({ id: "s1", created_at: now.toISOString(), invoice_type: "credit_sale", party_id: "c1", party_name: "عميل", subtotal: 650, discount: 50, extra_total: 0, total: 600, paid_amount: 0, invoice_items: [{ id: "l1", invoice_id: "s1", product_id: "p1", product_name: "صنف", qty: 5, price: 130, total: 650, discount: 0, unit: "قطعة", unit_cost: 100, unit_factor: 1 }], ...o }) as Invoice;
const ret = (o: Partial<Invoice>): Invoice => ({ id: "r1", created_at: now.toISOString(), invoice_type: "sale_return", party_id: "c1", party_name: "عميل", subtotal: 650, discount: 0, extra_total: 0, total: 650, paid_amount: 0, ref_invoice_id: "s1", invoice_items: [{ id: "l2", invoice_id: "r1", product_id: "p1", product_name: "صنف", qty: 5, price: 130, total: 650, discount: 0, unit: "قطعة", unit_cost: 100, unit_factor: 1 }], ...o }) as Invoice;

describe("ربح العميل في القايمة = ربح التقرير", () => {
  it("مرتجع كامل = ٠ مش −٥٠", () => {
    const r = profitRankingByCustomer([sale({}), ret({})], [prod], "month", null, now);
    const row = r!.customers[0]!;
    expect(Math.round(row.profit)).toBe(0);
  });
  it("مرتجع جزئي = ٦٠ (نصيب الخصم)", () => {
    const r = profitRankingByCustomer([sale({}), ret({ invoice_items: [{ id: "l2", invoice_id: "r1", product_id: "p1", product_name: "صنف", qty: 2, price: 130, total: 260, discount: 0, unit: "قطعة", unit_cost: 100, unit_factor: 1 }], total: 260, subtotal: 260 })], [prod], "month", null, now);
    expect(Math.round(r!.customers[0]!.profit)).toBe(60);
  });
});
