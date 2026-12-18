import { describe, expect, it } from "vitest";

import { adjustmentAfterLog, countRows, loggedDelta, movementRow } from "./stock-movements";

/**
 * A count and a hand-typed quantity changed the number on the item and left nothing behind, so
 * «حركة الصنف» showed a difference between the opening balance and reality with no reason next to
 * it. Each change is a line now, and the line has to agree with itself.
 */
describe("the line a stock change leaves", () => {
  it("a count from 100 to 95 leaves one line, and its numbers add up", () => {
    const row = movementRow({ productId: "p1", before: 100, after: 95, kind: "count", reference: "2026-12-14" });
    expect(row).toMatchObject({ product_id: "p1", qty_before: 100, qty_after: 95, delta: -5, kind: "count" });
    expect(row!.delta).toBe(row!.qty_after - row!.qty_before);
  });

  it("a hand-typed change from 95 to 90 leaves a manual line", () => {
    const row = movementRow({ productId: "p1", before: 95, after: 90, kind: "manual" });
    expect(row).toMatchObject({ delta: -5, kind: "manual" });
  });

  it("leaves nothing when the quantity did not move", () => {
    expect(movementRow({ productId: "p1", before: 100, after: 100, kind: "count" })).toBeNull();
  });

  it("counts one line per changed item, and none for the ones that matched", () => {
    const rows = countRows(
      [
        { productId: "p1", before: 100, after: 95 },
        { productId: "p2", before: 40, after: 40 },
        { productId: "p3", before: 10, after: 12 },
      ],
      "2026-12-14",
    );
    expect(rows.map((r) => [r.product_id, r.delta])).toEqual([["p1", -5], ["p3", 2]]);
  });

  it("takes what the log explains off the unexplained difference", () => {
    const rows = [{ delta: -5 }, { delta: -5 }];
    expect(loggedDelta(rows)).toBe(-10);
    // A difference of ten, all of it logged: nothing vague is left to show.
    expect(adjustmentAfterLog(-10, rows)).toBe(0);
    // History recorded before the log existed stays on the vague line.
    expect(adjustmentAfterLog(-15, rows)).toBe(-5);
  });
});
