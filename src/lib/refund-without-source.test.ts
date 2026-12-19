import { describe, expect, it } from "vitest";
import { refundPlan } from "./return-refund";

/**
 * مرتجع بعلامة «ردّ الكاش» من غير فاتورة أصلية (٢٠ ديسمبر ٢٠٢٦).
 *
 * الشاشة كانت بتحفظ `refund_kind`/`refund_cash` بس لما يكون فيه فاتورة أصلية مربوطة، فالعلامة
 * كانت بتضيع: المستند يتسجل إشعار دائن، رصيد العميل ينقص، والكاش اللي خده من الخزنة مش مسجل.
 *
 * القاعدة بعد الإصلاح: من غير فاتورة أصلية، السقف هو إجمالي المرتجع نفسه.
 */
describe("علامة الكاش على مرتجع من غير ربط", () => {
  it("بدون فاتورة أصلية: الكاش = إجمالي المرتجع", () => {
    expect(refundPlan({ returnTotal: 100, paidOnSource: 100, wantsCash: true })).toEqual({ kind: "cash", cashAmount: 100 });
  });

  it("بدون علامة: إشعار دائن زي الأول", () => {
    expect(refundPlan({ returnTotal: 100, paidOnSource: 100, wantsCash: false })).toEqual({ kind: "account", cashAmount: 0 });
  });

  it("مع فاتورة أصلية مدفوعة جزئيًا: السقف المدفوع", () => {
    expect(refundPlan({ returnTotal: 100, paidOnSource: 40, wantsCash: true })).toEqual({ kind: "cash", cashAmount: 40 });
  });

  it("كاش اترد قبل كده بيتخصم من المتاح", () => {
    expect(refundPlan({ returnTotal: 100, paidOnSource: 100, alreadyRefundedCash: 60, wantsCash: true })).toEqual({ kind: "cash", cashAmount: 40 });
  });
});
