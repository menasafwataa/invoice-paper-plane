import { describe, expect, it } from "vitest";
import { lastPartyNetPrices, lastPartyPrices } from "./accounting";
import type { Invoice } from "./types";

const invoice = (over: Partial<Invoice>): Invoice =>
  ({
    id: "i1",
    number: "1",
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "عميل",
    party_phone: null,
    subtotal: 0,
    discount: 0,
    total: 0,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-18T10:00:00.000Z",
    ...over,
  }) as Invoice;

/**
 * «آخر سعر للعميل» سعر **وحدة أساس** مش سعر سطر الكرتونة.
 *
 * عميل اشترى كرتونة بـ٢٤٠ (معامل ١٢، القطعة ٢٠) → فاتورة جديدة لقطعة واحدة كانت تاخد ٢٤٠ بدل ٢٠،
 * ومرتجع بيع بنفس الغلط ×١٢ (مراجعة ٦/١٠٠، ١٨ ديسمبر ٢٠٢٦).
 */
describe("last price per base unit", () => {
  const carton = invoice({
    id: "i1",
    invoice_items: [
      { product_id: "p1", product_name: "شاي", unit: "كرتونة", unit_factor: 12, qty: 1, price: 240, discount: 0, total: 240 },
    ],
  });

  it("divides a carton line by its factor", () => {
    const map = lastPartyPrices("p1", [carton]);
    expect(map.get("p1")).toBe(20);
  });

  it("divides the net price after the line discount too", () => {
    const discounted = invoice({
      id: "i2",
      invoice_items: [
        { product_id: "p1", product_name: "شاي", unit: "كرتونة", unit_factor: 12, qty: 1, price: 240, discount: 10, total: 216 },
      ],
    });
    expect(lastPartyNetPrices("p1", [discounted], ["credit_sale"]).get("p1")).toBe(18);
  });

  it("leaves a base-unit line alone", () => {
    const piece = invoice({
      id: "i3",
      invoice_items: [
        { product_id: "p2", product_name: "سكر", unit: "قطعة", unit_factor: 1, qty: 3, price: 10, discount: 0, total: 30 },
      ],
    });
    expect(lastPartyPrices("p1", [piece]).get("p2")).toBe(10);
  });

  it("takes the newest line when the party bought twice", () => {
    const older = invoice({ id: "i4", created_at: "2026-12-01T10:00:00.000Z", invoice_items: [
      { product_id: "p1", product_name: "شاي", unit: "قطعة", unit_factor: 1, qty: 1, price: 30, discount: 0, total: 30 },
    ] });
    expect(lastPartyPrices("p1", [carton, older]).get("p1")).toBe(20);
  });
});
