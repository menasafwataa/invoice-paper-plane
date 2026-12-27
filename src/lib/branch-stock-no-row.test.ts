import { describe, expect, it } from "vitest";
import { inventoryRowsFor } from "./inventory-source";
import type { Product } from "./types";

/**
 * **الصنف اللي مالوش صف في رصيد الفرع مش صفر** (٢٧ ديسمبر ٢٠٢٦، الوالد: «صفر مش إجابة»).
 *
 * `product_stock` مفيهاش صف لكل صنف: ٣٨ صنف في بيانات مينا مالهمش صف. الشاشة كانت بتعرض
 * `figures.get(id)?.qty ?? 0` — يعني الصنف اللي مالهوش صف يبان **فاضي** مهما كان رصيده.
 */
const p = (o: Record<string, unknown>) => ({ id: "x", name: "صنف", qty: 0, ...o }) as unknown as Product;
const view = (o: Record<string, unknown>) =>
  ({ filtering: false, scoped: false, branchId: null, branches: [], note: null, ...o }) as never;
const narrowedView = view({ filtering: true, branchId: "b1" });

describe("رصيد الفرع لما مفيش صف", () => {
  it("صف موجود ⇒ رقم الصف هو الرقم", () => {
    const rows = inventoryRowsFor([p({ id: "a", qty: 9 })], new Map([["a", { qty: 3 }]]), narrowedView, false).rows;
    expect(rows[0]!.qty).toBe(3);
  });

  it("مفيش صف ⇒ رقم الصنف نفسه، مش صفر", () => {
    const rows = inventoryRowsFor([p({ id: "a", qty: 9 })], new Map(), narrowedView, false).rows;
    expect(rows[0]!.qty).toBe(9);
  });

  it("صف بقيمة صفر ⇒ صفر (الفرع قال صفر، ده مش «مفيش صف»)", () => {
    const rows = inventoryRowsFor([p({ id: "a", qty: 9 })], new Map([["a", { qty: 0 }]]), narrowedView, false).rows;
    expect(rows[0]!.qty).toBe(0);
  });

  it("أرصدة الفرع مش على الجهاز ⇒ مفيش قايمة و«مش معروف»، مش صفر لكل صنف", () => {
    const out = inventoryRowsFor([p({ id: "a", qty: 9 })], new Map(), narrowedView, true);
    expect(out.rows).toEqual([]);
    expect(out.stockUnknown).toBe(true);
  });

  it("مفيش تضييق على فرع ⇒ الرقم زي ما هو", () => {
    const out = inventoryRowsFor([p({ id: "a", qty: 9 })], null, view({}), false);
    expect(out.rows[0]!.qty).toBe(9);
  });
});
