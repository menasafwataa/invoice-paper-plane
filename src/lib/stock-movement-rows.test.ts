import { describe, expect, it } from "vitest";
import { isRealMovementRow, movementRowFromQueue, needsDerivedMovements } from "./stock-movements-derive";

/**
 * **٣٥١ صف فاضي في جدول الحركات** (٢٩ ديسمبر ٢٠٢٦): معرّف وتاريخ بس، بلا صنف ولا كمية ولا نوع.
 * الصفوف دي هي اللي كانت بتقفل باب اشتقاق حركات الفواتير في كل نسخة، وبترجع تاني مع كل استعادة.
 */
describe("صفوف الحركات في ملف النسخة", () => {
  it("الصف الفاضي مش حركة، وصف الجرد حركة", () => {
    expect(isRealMovementRow({ id: "x", created_at: "2026-12-24T16:43:00.000Z" })).toBe(false);
    expect(isRealMovementRow({})).toBe(false);
    expect(isRealMovementRow(null)).toBe(false);
    expect(isRealMovementRow({ product_id: "p1", kind: "count", qty: 12 })).toBe(true);
    expect(isRealMovementRow({ product_id: "p1", kind: "manual", qty_before: 5, qty_after: 3, delta: -2 })).toBe(true);
    expect(isRealMovementRow({ product_id: "p1", kind: "count" })).toBe(false);
  });

  it("الاشتقاق بيفتح لو مفيش غير جرد أو مفيش غير صفوف فاضية", () => {
    expect(needsDerivedMovements([])).toBe(true);
    expect(needsDerivedMovements(null)).toBe(true);
    expect(needsDerivedMovements([{ id: "x", created_at: "2026-12-24T16:43:00.000Z" }])).toBe(true);
    expect(needsDerivedMovements([{ product_id: "p1", kind: "count", qty: 12 }])).toBe(true);
    expect(needsDerivedMovements([{ product_id: "p1", kind: "invoice", qty: -5 }])).toBe(false);
    expect(needsDerivedMovements([{ product_id: "p1", kind: "manual", qty: 3 }])).toBe(false);
  });

  it("الحركة من الطابور بتتكتب بأعمدتها، مش معرّف وتاريخ بس", () => {
    const at = Date.parse("2026-12-24T16:43:59.944Z");
    const row = movementRowFromQueue(
      { product_id: "p1", warehouse_id: null, qty_before: 5, qty_after: 3, delta: -2, kind: "manual" },
      "c1",
      at,
    );
    expect(row).toEqual({
      product_id: "p1", warehouse_id: null, qty_before: 5, qty_after: 3, delta: -2, kind: "manual",
      id: "c1", created_at: "2026-12-24T16:43:59.944Z",
    });
    expect(movementRowFromQueue({ payload: { product_id: "p2", kind: "count", qty: 4 }, id: "x1" }, "c2", at)?.["product_id"]).toBe("p2");
    expect(movementRowFromQueue({}, "c3", at)).toBeNull();
    expect(movementRowFromQueue(null, "", at)).toBeNull();
  });
});
