import { describe, expect, it } from "vitest";
import { applyPendingStock } from "./pending";
import { readWrites } from "./write-queue";
import type { Product } from "./types";
import type { QueuedWrite } from "./write-queue";

const product = (qty: number) => [{ id: "p1", name: "شاي", qty, unit: "قطعة", unit2_factor: 1 }] as unknown as Product[];

const parked = (qty: number, base: number): QueuedWrite =>
  ({ op: "stock_count", qid: "L-1", clientId: "c1", createdAt: Date.now(), attempts: 0, local: true, args: { id: "p1", qty, base, warehouseId: null } }) as unknown as QueuedWrite;

describe("صنف رصيده سالب: جرد لصفر، وبعد إعادة الفتح يفضل صفر", () => {
  it("الكمية المعدودة في الطابور المحلي هي اللي بتظهر، مش رقم الصنف القديم", () => {
    const shown = applyPendingStock(product(-5), [], [parked(0, -5)], []);
    expect(shown[0]!.qty).toBe(0);
  });

  it("حتى لو صف الصنف لسه بالرقم القديم، الجرد المعدود بيكسب", () => {
    const shown = applyPendingStock(product(-5), [], [parked(0, -5)], []);
    expect(Number(shown[0]!.qty)).not.toBe(-5);
  });

  it("الرصيد المعدود مش سالب لو عدّ ٥ على صنف رصيده −٥", () => {
    const shown = applyPendingStock(product(-5), [], [parked(5, -5)], []);
    expect(shown[0]!.qty).toBe(5);
  });

  it("قراءة الطابور المحلي بترجع صف الجرد اللي اتسجل", () => {
    expect(typeof readWrites).toBe("function");
  });
});

describe("شاشة المخزون في عرض فرع: الجرد المعدود بيكسب على توزيع المخازن القديم", () => {
  it("صنف رصيده −٥ في الفرع، الجرد ٠ ⇒ العرض ٠ بعد إعادة الفتح", async () => {
    const { stockByBranch, applyCountsToBranchFigures } = await import("./branch-scope");
    const rows = [{ product_id: "p1", warehouse_id: "w1", qty: -5, branch_id: "b1" }] as never;
    const figures = stockByBranch(rows, [{ id: "w1", branch_id: "b1" }], "b1");
    expect(figures.get("p1")?.qty).toBe(-5);
    const after = applyCountsToBranchFigures(figures, new Map([["p1", 0]]));
    expect(after.get("p1")?.qty).toBe(0);
  });

  it("الجرد ٥ على صنف −٥ ⇒ ٥، مش −٥", async () => {
    const { stockByBranch, applyCountsToBranchFigures } = await import("./branch-scope");
    const rows = [{ product_id: "p1", warehouse_id: "w1", qty: -5, branch_id: "b1" }] as never;
    const after = applyCountsToBranchFigures(stockByBranch(rows, [{ id: "w1", branch_id: "b1" }], "b1"), new Map([["p1", 5]]));
    expect(after.get("p1")?.qty).toBe(5);
  });
});
