import { describe, expect, it } from "vitest";
import { normalizePaidParts, partsTotal } from "./paid-parts";

describe("how an invoice's paid amount is split", () => {
  it("keeps every method with its own amount", () => {
    const parts = normalizePaidParts(
      [
        { amount: 500, method: "نقدي" },
        { amount: 300, method: "إنستا باي", reference: " TRX-9 " },
      ],
      800,
    );
    expect(parts).toEqual([
      { method: "نقدي", amount: 500, reference: null },
      { method: "إنستا باي", amount: 300, reference: "TRX-9" },
    ]);
    expect(partsTotal(parts)).toBe(800);
  });

  it("drops the rows left at zero, and stores nothing when nothing was paid", () => {
    expect(normalizePaidParts([{ amount: 0, method: "نقدي" }], 0)).toBeNull();
    expect(normalizePaidParts([{ amount: 0, method: "نقدي" }, { amount: 250, method: "محفظة إلكترونية" }], 250)).toEqual([
      { method: "محفظة إلكترونية", amount: 250, reference: null },
    ]);
  });

  it("falls back to the one method the screen already knows when nothing was split", () => {
    expect(normalizePaidParts([], 400, { method: "نقدي", amount: 400 })).toEqual([{ method: "نقدي", amount: 400, reference: null }]);
    // No method known and no split: nothing to record, and the invoice reads as paid with no method.
    expect(normalizePaidParts([], 400)).toBeNull();
  });

  it("never invents parts for a return or an unpaid invoice", () => {
    expect(normalizePaidParts([{ amount: 100, method: "نقدي" }], 0)).toBeNull();
  });

  it("sums to the same figure however the parts are arranged", () => {
    const a = normalizePaidParts([{ amount: 333.33, method: "نقدي" }, { amount: 166.67, method: "شيك" }], 500);
    expect(partsTotal(a)).toBe(500);
  });
});
