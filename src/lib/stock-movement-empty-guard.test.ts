import { describe, expect, it } from "vitest";
import { isRealMovement } from "./data";

/**
 * **٣٥١ من ٧٠٤ حركة مخزون في بيانات مينا فاضية** — معرّف وتاريخ بس، بلا صنف ولا كمية ولا نوع.
 * الحارس: الحركة لازم تقول أي صنف، وإيه اللي اتغيّر، وليه.
 */
describe("حارس الحركة الفاضية", () => {
  it("صف بمعرّف وتاريخ بس مرفوض", () => {
    expect(isRealMovement({})).toBe(false);
    expect(isRealMovement({ id: "x", created_at: "2026-12-28T10:00:00Z" } as never)).toBe(false);
  });

  it("صنف بلا كمية أو نوع مرفوض", () => {
    expect(isRealMovement({ product_id: "p1" })).toBe(false);
    expect(isRealMovement({ product_id: "p1", kind: "count" })).toBe(false);
    expect(isRealMovement({ kind: "count", delta: 3 })).toBe(false);
  });

  it("حركة كاملة مقبولة، والصفر كمية حقيقية", () => {
    expect(isRealMovement({ product_id: "p1", kind: "count", qty_before: 5, qty_after: 8, delta: 3 })).toBe(true);
    expect(isRealMovement({ product_id: "p1", kind: "count", qty_before: 0, qty_after: 0, delta: 0 })).toBe(true);
  });
});
