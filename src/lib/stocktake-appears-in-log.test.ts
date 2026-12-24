import { describe, expect, it } from "vitest";
import { pendingAsStockMovements } from "./pending";

/**
 * **الجرد سطر في السلسلة، مش تعديل على الافتتاحي** (٢٤ ديسمبر ٢٠٢٦، ٣٤٤): عدّ ١٦ على صنف ٢٠ كان
 * بيخلّي الافتتاحي +18 ومفيش سطر «جرد». الحارس ده بيثبت إن صف `stock_count` بيتحوّل لسطر حركة
 * بكميته قبل وبعد، فالسلسلة تحسبه والافتتاحي يفضل +20.
 */
describe("صف الجرد في سجل الحركات", () => {
  it("stock_count يطلع سطر «جرد» بـ before/after/delta", () => {
    const writes = [{ op: "stock_count", args: { id: "p1", qty: 16, base: 20, warehouseId: null }, clientId: "c1", createdAt: 1 }] as never;
    const rows = pendingAsStockMovements(writes);
    const count = rows.find((r) => r.kind === "count");
    expect(count).toBeTruthy();
    expect(Number(count!.qty_before)).toBe(20);
    expect(Number(count!.qty_after)).toBe(16);
    expect(Number(count!.delta)).toBe(-4);
  });
});
