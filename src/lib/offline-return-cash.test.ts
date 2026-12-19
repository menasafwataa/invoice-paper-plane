import { describe, expect, it } from "vitest";
import { invoiceEffect } from "./pending";

/**
 * المرتجع الكاش على شاشة الجهاز.
 *
 * `invoiceEffect` هي اللي بتحسب أثر الفاتورة على رصيد الطرف في الطريق اللي بيقرأ من الجهاز
 * (الطابور + الفواتير اللي لسه ما نزلتش). كانت بترجّع `-total` لأي مرتجع، من غير ما تبص على
 * `refund_cash` — يعني العميل اللي اترد له الكاش كان رصيده بينزل بقيمة المرتجع كاملة.
 */
describe("invoiceEffect — المرتجع الكاش", () => {
  it("مرتجع بضاعة اتردّ كاشها كله: أثره على الرصيد صفر", () => {
    const effect = invoiceEffect({
      invoice_type: "sale_return",
      total: 1000,
      paid_amount: 0,
      refund_cash: 1000,
    } as never);
    expect(effect).toEqual({ side: "customer", amount: 0 });
  });

  it("مرتجع اتردّ منه كاش جزء: الباقي بس هو اللي بينزل من الرصيد", () => {
    const effect = invoiceEffect({
      invoice_type: "sale_return",
      total: 1000,
      paid_amount: 0,
      refund_cash: 200,
    } as never);
    expect(effect).toEqual({ side: "customer", amount: -800 });
  });

  it("مرتجع من غير كاش (إشعار دائن) زي ما كان", () => {
    const effect = invoiceEffect({
      invoice_type: "sale_return",
      total: 1000,
      paid_amount: 0,
      refund_cash: null,
    } as never);
    expect(effect).toEqual({ side: "customer", amount: -1000 });
  });

  it("مرتجع مشتريات بالكاش: على المورد صفر", () => {
    const effect = invoiceEffect({
      invoice_type: "purchase_return",
      total: 500,
      paid_amount: 0,
      refund_cash: 500,
    } as never);
    expect(effect).toEqual({ side: "supplier", amount: 0 });
  });
});
