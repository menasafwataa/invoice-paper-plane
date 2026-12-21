import { describe, expect, it } from "vitest";
import { homeStockSource } from "./home-stock";

/**
 * كارت المخزون في الرئيسية لازم يقول نفس رقم شاشة المخزون، وما يقولش «خلص» لما الأرصدة ما نزلتش.
 */
const products = [
  { id: "a", name: "أ", qty: 5 },
  { id: "b", name: "ب", qty: 0 },
  { id: "c", name: "ج", qty: 12 },
];
const figures = new Map([
  ["a", { qty: 0 }],
  ["b", { qty: 7 }],
  ["c", { qty: 12 }],
]);

describe("homeStockSource", () => {
  it("من غير فلتر فرع: كمية الشركة زي ما هي", () => {
    expect(homeStockSource(products, figures, { narrowed: false, figuresMissing: false })).toEqual(products);
  });

  it("مع فلتر فرع: الكميات بقت من أرصدة الفرع", () => {
    const out = homeStockSource(products, figures, { narrowed: true, figuresMissing: false });
    expect(out.map((p) => p.qty)).toEqual([0, 7, 12]);
  });

  it("صنف مش في أرصدة الفرع = صفر (مش كمية الشركة)", () => {
    const out = homeStockSource([{ id: "zz", qty: 40 }], figures, { narrowed: true, figuresMissing: false });
    expect(out[0]!.qty).toBe(0);
  });

  it("أرصدة الفرع مش على الجهاز: مفيش قايمة خالص — مش كل الأصناف «خلصت»", () => {
    expect(homeStockSource(products, figures, { narrowed: true, figuresMissing: true })).toEqual([]);
  });

  it("من غير خريطة أرصدة أصلاً: بنرجع لكمية الشركة بدل ما نخترع أصفار", () => {
    expect(homeStockSource(products, null, { narrowed: true, figuresMissing: true })).toEqual(products);
  });
});
