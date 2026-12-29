import { describe, expect, it } from "vitest";
import { deleteImpact, overReturnLine } from "./invoice-delete-text";

const money = (n: number) => `${n.toFixed(2)} ج.م`;

describe("delete dialog says what happens to the money", () => {
  it("مرتجع ١٥٠ على فاتورة ١٠٠٠: القيمة والعدد في الكلام", () => {
    const r = deleteImpact({ total: 1000, returnsCount: 1, returnsTotal: 150, paidTotal: 0, money });
    expect(r.returnsLine).toContain("150.00");
    expect(r.returnsLine).toContain("1");
    expect(r.returnsLine).toContain("هيتحذفوا معاها");
    expect(r.overReturn).toBe(false);
  });

  it("سند مسجّل على الفاتورة: مبلغه بيتقال", () => {
    const r = deleteImpact({ total: 1000, returnsCount: 0, returnsTotal: 0, paidTotal: 400, money });
    expect(r.paidLine).toContain("400.00");
    expect(r.returnsLine).toBe("");
  });

  it("بدون سندات: نفس السطر القديم (ما يتغيرش لو مفيش رقم)", () => {
    const r = deleteImpact({ total: 1000, returnsCount: 0, returnsTotal: 0, paidTotal: 0, money });
    expect(r.paidLine).toContain("هيفضل زي ما هو");
    expect(r.paidLine).not.toContain("0.00");
  });

  it("مرتجعات أكبر من الفاتورة: بيتحذّر بالفرق", () => {
    const r = deleteImpact({ total: 100, returnsCount: 2, returnsTotal: 250, paidTotal: 0, money });
    expect(r.overReturn).toBe(true);
    expect(overReturnLine(150, money)).toContain("150.00");
  });
});
