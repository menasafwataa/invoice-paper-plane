import { describe, expect, it } from "vitest";
import { normalizePaidParts, paidFromInput, paidPartsGap, partsTotal, paidPartLabel, paidWithoutMethodLabel } from "./paid-parts";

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

describe("parts above the invoice total", () => {
  it("keeps a split that adds up to the money collected, over the total as well", () => {
    const parts = [
      { amount: 15000, method: "cash" },
      { amount: 6000, method: "wallet" },
    ];
    const stored = normalizePaidParts(parts, 21000);
    expect(partsTotal(stored)).toBe(21000);
  });
});

describe("paidFromInput", () => {
  it("keeps a collected amount above the invoice total", () => {
    expect(paidFromInput({ cashMode: false, total: 11821.5, partsTotal: 0, typed: 21000 })).toBe(21000);
    expect(paidFromInput({ cashMode: false, total: 11821.5, partsTotal: 21000, typed: 0 })).toBe(21000);
  });

  it("pays a نقدي invoice in full and never returns a negative", () => {
    // «فاضي» مش صفر (٢٣ ديسمبر، ٢٨٩): النقدي بيدفع بالكامل لما الخانة **ما اتلمستش** (`touched: false`)،
    // والخانة اللي اتكتب فيها صفر معناها صفر. التست كان بيبعت صفر بلا `touched` فبقى يقيس «صفر مدفوع».
    expect(paidFromInput({ cashMode: true, total: 1413, partsTotal: 0, typed: 0, touched: false })).toBe(1413);
    expect(paidFromInput({ cashMode: true, total: 1413, partsTotal: 0, typed: 0, touched: true })).toBe(0);
    expect(paidFromInput({ cashMode: false, total: 1413, partsTotal: 0, typed: -50 })).toBe(0);
  });
});

describe("paidPartsGap", () => {
  it("is zero when the parts describe exactly the paid amount", () => {
    expect(paidPartsGap([{ amount: 400 }, { amount: 300 }], 700)).toBe(0);
    expect(paidPartsGap([], 0)).toBe(0);
  });

  it("says how much more the parts hold than the invoice says was paid", () => {
    expect(paidPartsGap([{ amount: 700 }], 400)).toBe(300);
  });

  it("says how much of the paid amount has no part behind it", () => {
    expect(paidPartsGap([{ amount: 100 }], 400)).toBe(-300);
  });

  it("keeps half pounds exact instead of drifting in floating point", () => {
    expect(paidPartsGap([{ amount: 12.5 }, { amount: 0.1 }], 12.6)).toBe(0);
  });
});

describe("the method shown beside a paid part", () => {
  it("never prints «آجل» as if it were a way money arrived", () => {
    // A paid amount recorded while the screen sat on «آجل» used to print «آجل: 1,600» under
    // «المدفوع 1,600» — the same invoice contradicting itself on one line.
    expect(paidPartLabel("آجل")).toBe(paidWithoutMethodLabel);
    expect(paidPartLabel("credit")).toBe(paidWithoutMethodLabel);
    expect(paidPartLabel("")).toBe(paidWithoutMethodLabel);
    expect(paidPartLabel(null)).toBe(paidWithoutMethodLabel);
  });

  it("leaves a real method alone", () => {
    expect(paidPartLabel("نقدي")).toBe("نقدي");
    expect(paidPartLabel("إنستا باي")).toBe("إنستا باي");
    expect(paidPartLabel("تحويل بنكي")).toBe("تحويل بنكي");
  });
});
