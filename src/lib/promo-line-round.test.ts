import { describe, it, expect } from "vitest";
import { applyPromotions } from "./promotions";
import type { InvoiceItem, Product } from "./types";
describe("تقريب عرض الكمية", () => {
  it("10 × 50.15 بخصم ٥٪ = 476.43 زي Postgres", () => {
    const items = [{ product_id: "p1", product_name: "x", qty: 10, price: 50.15, discount: 0, unit: "قطعة", unit_factor: 1, total: 501.5 } as InvoiceItem];
    const promos = [{ id: "pr1", product_id: "p1", name: "خصم", min_qty: 10, kind: "percent", value: 5, active: true, starts_on: null, ends_on: null }] as never;
    const out = applyPromotions(items, promos, new Map([["p1", { id: "p1", unit: "قطعة" } as Product]]), "2026-12-18");
    expect(out[0]!.total).toBe(476.43);
  });
});
