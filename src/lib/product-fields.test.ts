import { describe, expect, it } from "vitest";
import { PRODUCT_MORE_KEYS, PRODUCT_PRIMARY_KEYS, PRODUCT_REQUIRED_KEYS } from "./product-fields";

/**
 * «طفل يعرف يتعامل معاها»: three fields first, the rest under «تفاصيل أكتر». The one thing that must
 * never happen is a required field folded away - the child would fill the visible three, tap save,
 * and be told about a field they cannot see.
 */
describe("the item form, folded", () => {
  it("shows what a shop starts with, purchase price included", () => {
    // سعر الشراء ظاهر من ٢٣ ديسمبر ٢٠٢٦: مخبّي كان معناه أصناف بتتسجل بتكلفة صفر.
    expect([...PRODUCT_PRIMARY_KEYS]).toEqual(["name", "sale_price", "cost_price", "qty"]);
  });

  it("never folds a required field", () => {
    for (const key of PRODUCT_REQUIRED_KEYS) {
      expect(PRODUCT_MORE_KEYS as readonly string[]).not.toContain(key);
      expect(PRODUCT_PRIMARY_KEYS as readonly string[]).toContain(key);
    }
  });

  it("keeps every field somewhere: folded, never dropped", () => {
    const all = [...PRODUCT_PRIMARY_KEYS, ...PRODUCT_MORE_KEYS];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(10);
  });
});
