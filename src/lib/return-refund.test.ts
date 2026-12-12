import { describe, expect, it } from "vitest";
import { refundLineOf, refundPlan } from "./return-refund";
import { invoiceBalance } from "./accounting";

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

describe("invoiceBalance على مرتجع كاش", () => {
  const inv = (over: Record<string, unknown>) => ({
    id: "r1",
    invoice_type: "sale_return" as const,
    party_id: "c1",
    party_type: "customer" as const,
    created_at: "2026-12-12T10:00:00Z",
    total: 200,
    paid_amount: 0,
    ...over,
  });
  const sale = { id: "s1", invoice_type: "credit_sale" as const, party_id: "c1", party_type: "customer" as const, created_at: "2026-12-01T10:00:00Z", total: 1000, paid_amount: 300 };

  it("إرجاع كاش: الرصيد الحالي ما ينقصش — الفلوس اللي رجعت مسجلة في سند", () => {
    const bal = invoiceBalance(inv({ refund_kind: "cash", refund_cash: 200 }) as never, 0, [sale, inv({ refund_kind: "cash", refund_cash: 200 })] as never, [] as never, "customer");
    expect(bal.current).toBe(700);
  });

  it("إشعار دائن: الرصيد ينقص بقيمة المرتجع", () => {
    const bal = invoiceBalance(inv({ refund_kind: "account" }) as never, 0, [sale, inv({ refund_kind: "account" })] as never, [] as never, "customer");
    expect(bal.current).toBe(500);
  });
});
