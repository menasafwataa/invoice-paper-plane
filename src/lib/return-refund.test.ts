import { describe, expect, it } from "vitest";
import { refundPlan } from "./return-refund";

describe("refundPlan", () => {
  it("إشعار دائن: مفيش كاش بيتحرك", () => {
    expect(refundPlan({ returnTotal: 200, paidOnSource: 300, wantsCash: false })).toEqual({
      kind: "account",
      cashAmount: 0,
    });
  });

  it("إرجاع كاش في حدود اللي اتدفع", () => {
    expect(refundPlan({ returnTotal: 200, paidOnSource: 300, wantsCash: true })).toEqual({
      kind: "cash",
      cashAmount: 200,
    });
  });

  it("الكاش ما يعدّيش اللي اتدفع فعلاً", () => {
    expect(refundPlan({ returnTotal: 500, paidOnSource: 300, wantsCash: true })).toEqual({
      kind: "cash",
      cashAmount: 300,
    });
  });

  it("ناقص الكاش اللي اترد قبل كده على نفس الفاتورة", () => {
    expect(
      refundPlan({ returnTotal: 200, paidOnSource: 300, alreadyRefundedCash: 250, wantsCash: true }),
    ).toEqual({ kind: "cash", cashAmount: 50 });
  });

  it("لو مفيش حاجة متبقية يتحول إشعار دائن", () => {
    expect(
      refundPlan({ returnTotal: 200, paidOnSource: 300, alreadyRefundedCash: 300, wantsCash: true }),
    ).toEqual({ kind: "account", cashAmount: 0 });
  });

  it("فاتورة آجل مدفوعة صفر: مفيش كاش يترد", () => {
    expect(refundPlan({ returnTotal: 200, paidOnSource: 0, wantsCash: true })).toEqual({
      kind: "account",
      cashAmount: 0,
    });
  });
});
