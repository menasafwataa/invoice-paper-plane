import { describe, expect, it } from "vitest";
import { applyPromotions, nextPromo, promoActive } from "./promotions";
import type { InvoiceItem, Promotion } from "./types";

const P = (o: Partial<Promotion>): Promotion => ({ id: "pr1", product_id: "p1", name: "", min_qty: 10, kind: "percent", value: 5, starts_on: null, ends_on: null, active: true, ...o });
const line = (qty: number, o: Partial<InvoiceItem> = {}): InvoiceItem => ({ product_id: "p1", product_name: "سكر", unit: "قطعة", qty, price: 10, total: qty * 10, discount: 0, unit_factor: 1, ...o });
const units = new Map([["p1", { unit: "قطعة" }]]);
const TODAY = "2026-12-01";

describe("quantity promotions", () => {
  it("applies instantly at the minimum quantity and removes below it", () => {
    const on = applyPromotions([line(10)], [P({})], units, TODAY);
    expect(on[0]!.discount).toBe(5);
    expect(on[0]!.total).toBe(95);
    expect(on[0]!.promo_discount).toBe(5);
    const off = applyPromotions([{ ...on[0]!, qty: 9 }], [P({})], units, TODAY);
    expect(off[0]!.discount).toBe(0);
    expect(off[0]!.promo_name).toBeNull();
    expect(off[0]!.total).toBe(90);
  });
  it("is idempotent", () => {
    const once = applyPromotions([line(12)], [P({})], units, TODAY);
    expect(applyPromotions(once, [P({})], units, TODAY)).toEqual(once);
  });
  it("amount-off per unit", () => {
    const r = applyPromotions([line(10)], [P({ kind: "amount", value: 1 })], units, TODAY);
    expect(r[0]!.total).toBe(90);
    expect(r[0]!.promo_discount).toBe(10);
  });
  it("bonus adds a free line per full multiple and removes it when quantity drops", () => {
    const r = applyPromotions([line(25)], [P({ kind: "bonus", value: 1 })], units, TODAY);
    expect(r).toHaveLength(2);
    expect(r[1]!).toMatchObject({ qty: 2, price: 0, total: 0, promo_kind: "bonus", promo_discount: 20 });
    const back = applyPromotions([{ ...r[0]!, qty: 5 }, r[1]!], [P({ kind: "bonus", value: 1 })], units, TODAY);
    expect(back).toHaveLength(1);
    expect(back[0]!.promo_name).toBeNull();
  });
  it("carton quantity counts in base units", () => {
    const r = applyPromotions([line(1, { unit: "كرتونة", unit_factor: 12, price: 120, total: 120 })], [P({})], units, TODAY);
    expect(r[0]!.discount).toBe(5);
  });
  it("respects dates and the on/off switch", () => {
    expect(promoActive(P({ ends_on: "2026-11-30" }), TODAY)).toBe(false);
    expect(promoActive(P({ starts_on: "2026-12-02" }), TODAY)).toBe(false);
    expect(promoActive(P({ active: false }), TODAY)).toBe(false);
    expect(applyPromotions([line(10)], [P({ active: false })], units, TODAY)[0]!.discount).toBe(0);
  });
  it("keeps a bigger manual discount and picks the best of several promos", () => {
    expect(applyPromotions([line(10, { discount: 20, total: 80 })], [P({})], units, TODAY)[0]!.discount).toBe(20);
    const r = applyPromotions([line(20)], [P({}), P({ id: "pr2", min_qty: 20, value: 8 })], units, TODAY);
    expect(r[0]!.discount).toBe(8);
  });
  it("hints how many more units reach the offer", () => {
    expect(nextPromo(line(7), [P({})], TODAY)?.missing).toBe(3);
    expect(nextPromo(line(10, { promo_name: "x" }), [P({})], TODAY)).toBeNull();
  });
});
