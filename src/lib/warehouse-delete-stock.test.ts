import { describe, expect, it } from "vitest";
import { warehouseLoad } from "./warehouse-stock";

/**
 * حذف مخزن فيه بضاعة (١٩ ديسمبر ٢٠٢٦).
 *
 * القاعدة بترفض الحذف، والشاشة كانت بتحطه في الطابور: المخزن يختفي من القايمة وتوست يقول «اتحذف»
 * وتوست تاني يقول «السيرفر رفض». الشاشة بتحسب الحمل قبل ما تكتب.
 */
const rows = [
  { warehouse_id: "w1", qty: 100 },
  { warehouse_id: "w1", qty: 20 },
  { warehouse_id: "w1", qty: 0 },
  { warehouse_id: "w1", qty: -5 },
  { warehouse_id: "w2", qty: 40 },
];

describe("حمل المخزن", () => {
  it("بيجمع الكميات المطلقة وبيعدّ الأصناف اللي ليهم رصيد", () => {
    expect(warehouseLoad(rows, "w1")).toEqual({ qty: 125, items: 3 });
  });

  it("المخزن التاني ليه رقمه لوحده", () => {
    expect(warehouseLoad(rows, "w2")).toEqual({ qty: 40, items: 1 });
  });

  it("مخزن فاضي = صفر صنف (الحذف مسموح)", () => {
    expect(warehouseLoad(rows, "w3")).toEqual({ qty: 0, items: 0 });
  });
});

import { stockValue } from "./warehouse-stock";

describe("قيمة اللي في المخزن", () => {
  it("بتحسب الكمية × سعر الشراء وبتقول اللي من غير سعر", () => {
    expect(stockValue([{ qty: 36, cost: 10 }, { qty: 10, cost: 0 }, { qty: 5, cost: 2.5 }])).toEqual({ value: 372.5, unpriced: 1 });
  });

  it("صف بكمية صفر من غير سعر مش بيتحسب", () => {
    expect(stockValue([{ qty: 0, cost: 0 }])).toEqual({ value: 0, unpriced: 0 });
  });
});
