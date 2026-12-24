import { describe, expect, it } from "vitest";
import { CASH_REFUND_BLOCKED_REASON, cashRefundBlockReason, cashRefundBlocked, refundPlan } from "./return-refund";

/**
 * **مرتجع على فاتورة آجل غير مدفوعة** (٢٤ ديسمبر ٢٠٢٦): الخانة تتعطل، والسبب يتقال.
 */
describe("cashRefundBlocked", () => {
  it("فاتورة آجل ما اتدفعش فيها حاجة: الخانة متعطلة والسبب مكتوب", () => {
    const o = { isReturn: true, hasSource: true, sourcePaid: 0 };
    expect(cashRefundBlocked(o)).toBe(true);
    expect(cashRefundBlockReason(o)).toBe(CASH_REFUND_BLOCKED_REASON);
  });

  it("فاتورة مدفوعة (نقدي أو آجل مدفوع): الخانة شغالة", () => {
    expect(cashRefundBlocked({ isReturn: true, hasSource: true, sourcePaid: 500 })).toBe(false);
    expect(cashRefundBlockReason({ isReturn: true, hasSource: true, sourcePaid: 500 })).toBeNull();
  });

  it("مرتجع من غير فاتورة أصلية: مفيش مدفوع نحسب عليه، فمش متعطلة", () => {
    expect(cashRefundBlocked({ isReturn: true, hasSource: false, sourcePaid: null })).toBe(false);
  });

  it("فاتورة مش مرتجع: مفيش خانة أصلًا", () => {
    expect(cashRefundBlocked({ isReturn: false, hasSource: true, sourcePaid: 0 })).toBe(false);
  });

  it("المدفوع السالب بيتحسب صفر", () => {
    expect(cashRefundBlocked({ isReturn: true, hasSource: true, sourcePaid: -50 })).toBe(true);
  });

  it("حتى لو الخانة اتفعلت بالغلط، الحساب ما بيطلعش كاش على فاتورة ما اتدفعش", () => {
    const plan = refundPlan({ returnTotal: 300, paidOnSource: 0, wantsCash: true });
    expect(plan).toEqual({ kind: "account", cashAmount: 0 });
  });
});
