import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { linkedPaidToInvoice, paidOnInvoice } from "./accounting";
import { cashRefundBlockReason, refundPlan } from "./return-refund";
import type { Invoice, Payment } from "./types";

/**
 * **سقف «ردّ الكاش» في المرتجع = رقم «المدفوع» اللي على الفاتورة** (٢٩ ديسمبر ٢٠٢٦، مراجعة شاشة
 * الفاتورة/المرتجعات).
 *
 * الشاشة كانت بتقرا `source.paid_amount` الخام، والورق والشاشة بيقولوا «مدفوع» بمعنى تاني
 * (`paidOnInvoice` + السندات المربوطة بالفاتورة في `invoiceBalance`). النتيجة: فاتورة آجلة ١٠٠٠
 * اتقضت بسند ١٠٠٠ مربوط بيها — الفاتورة تقول «مدفوع ١٠٠٠ / الباقي ٠»، والمرتجع يقول «الفاتورة مش
 * مدفوعة — مفيش كاش اتدفع يترد» ويحوّل الفلوس إشعار دائن.
 */

const credit = {
  id: "inv-1",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 0,
  payment_recorded: true,
  created_at: "2026-12-01T10:00:00Z",
} as unknown as Invoice;

const voucher = {
  id: "pay-1",
  party_type: "customer",
  direction: "in",
  amount: 1000,
  invoice_id: "inv-1",
  created_at: "2026-12-02T10:00:00Z",
} as unknown as Payment;

/** نفس اللي الشاشة بتحسبه دلوقتي. */
const paidOnSource = (source: Invoice, payments: Payment[], supplier = false) =>
  paidOnInvoice(source) + linkedPaidToInvoice(source.id, payments, supplier ? "supplier" : "customer");

describe("سقف ردّ الكاش على فاتورة اتقضت بسند مربوط", () => {
  it("السند المربوط بيدخل في المدفوع — الكاش مسموح بقيمة المرتجع", () => {
    expect(paidOnSource(credit, [voucher])).toBe(1000);
    const blocked = cashRefundBlockReason({ isReturn: true, hasSource: true, sourcePaid: paidOnSource(credit, [voucher]) });
    expect(blocked).toBeNull();
    const plan = refundPlan({ returnTotal: 1000, paidOnSource: paidOnSource(credit, [voucher]), wantsCash: true });
    expect(plan).toEqual({ kind: "cash", cashAmount: 1000 });
  });

  it("العمود لوحده (الطريقة القديمة) كان بيعطّل الخانة ويحوّل الفلوس إشعار", () => {
    const raw = Number(credit.paid_amount) || 0;
    expect(cashRefundBlockReason({ isReturn: true, hasSource: true, sourcePaid: raw })).not.toBeNull();
    expect(refundPlan({ returnTotal: 1000, paidOnSource: raw, wantsCash: true })).toEqual({ kind: "account", cashAmount: 0 });
  });

  it("بيع نقدي قديم مكتوب paid_amount = 0 مدفوع بالكامل — الكاش مسموح", () => {
    const oldCash = { id: "inv-2", invoice_type: "cash_sale", total: 300, paid_amount: 0 } as unknown as Invoice;
    expect(paidOnSource(oldCash, [])).toBe(300);
    expect(cashRefundBlockReason({ isReturn: true, hasSource: true, sourcePaid: paidOnSource(oldCash, []) })).toBeNull();
  });

  it("سند استرداد مربوط بيقلّل المتاح مش بيزوّده", () => {
    const refundOut = {
      id: "pay-2",
      party_type: "customer",
      direction: "out",
      amount: 400,
      invoice_id: "inv-1",
      created_at: "2026-12-03T10:00:00Z",
    } as unknown as Payment;
    expect(paidOnSource(credit, [voucher, refundOut])).toBe(600);
    expect(refundPlan({ returnTotal: 1000, paidOnSource: paidOnSource(credit, [voucher, refundOut]), wantsCash: true })).toEqual({
      kind: "cash",
      cashAmount: 600,
    });
  });

  it("الشاشة بتستخدم المبلغ المركّب في المكانين — الحارس والخطة", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
    expect(src).toMatch(/const sourcePaidOnSource = source\s*\?[\s\S]{0,220}paidOnInvoice\(source\)/);
    expect(src).toMatch(/linkedPaidToInvoice\(source\.id, payments/);
    expect(src).toMatch(/sourcePaid: sourcePaidOnSource/);
    expect(src).toMatch(/paidOnSource: source \? sourcePaidOnSource \?\? 0 : total/);
    // الطريقة القديمة (العمود الخام) ما ترجعش.
    expect(src).not.toMatch(/sourcePaid: source \? Number\(source\.paid_amount\) \|\| 0 : null/);
    expect(src).not.toMatch(/paidOnSource: source \? Number\(source\.paid_amount\) \|\| 0 : total/);
  });
});
