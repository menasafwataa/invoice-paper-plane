import { describe, expect, it } from "vitest";
import { refundLineOf, refundPlan } from "./return-refund";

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

describe("refundLineOf", () => {
  const ret = (over: Record<string, unknown>) => ({ invoice_type: "sale_return", total: 200, ...over });

  it("مرتجع كاش بيقول المبلغ اللي اترد فعلًا", () => {
    expect(refundLineOf(ret({ refund_kind: "cash", refund_cash: 150 }))).toEqual({
      label: "cash",
      amount: 150,
      cash: true,
    });
  });

  it("إشعار دائن بيقول قيمته", () => {
    expect(refundLineOf(ret({ refund_kind: "account" }))).toEqual({
      label: "account",
      amount: 200,
      cash: false,
    });
  });

  it("مرتجع قديم من غير refund_kind بيتقال عليه قديم", () => {
    expect(refundLineOf(ret({}))?.label).toBe("legacy");
  });

  it("الفاتورة العادية مالهاش سطر مرتجع", () => {
    expect(refundLineOf({ invoice_type: "credit_sale", total: 1000 })).toBeNull();
  });
});
