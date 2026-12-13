import { describe, expect, it } from "vitest";
import { devicePartyBalances } from "./party-balances";
import { pendingAsInvoices, pendingAsPayments } from "./pending";
import type { QueuedInvoice } from "./offline-queue";
import type { Invoice, Payment } from "./types";

/**
 * مرتجع كاش اتعمل أوفلاين: الرصيد على الجهاز لازم يساوي اللي هيطلع بعد المزامنة بالقرش.
 *
 * السيرفر بيكتب سند صرف (amount = -refund) جوه save_invoice_once، والسند ده هو اللي بيرجّع المبلغ
 * على الحساب. قبل المزامنة مفيش سند على الجهاز، فالكاش بيتضاف من الفاتورة اللي في الطابور — مرة
 * واحدة، ولما توصل الفاتورة تخرج من الطابور والسند ياخد دوره (فمافيش سند تاني على القاعدة).
 */
const customers = [{ id: "c1", opening_balance: 500 }] as never;

const sale = {
  id: "A1",
  invoice_type: "credit_sale",
  party_id: "c1",
  total: 1000,
  paid_amount: 300,
} as unknown as Invoice;

const ret = {
  id: "A2",
  invoice_type: "sale_return",
  party_id: "c1",
  total: 200,
  paid_amount: 0,
  ref_invoice_id: "A1",
} as unknown as Invoice;

const receipt = { id: "P1", party_type: "customer", party_id: "c1", amount: 150, direction: "in" } as unknown as Payment;

const queued = (): QueuedInvoice =>
  ({
    localId: "L1",
    createdAt: 1700000000000,
    attempts: 0,
    invoice: {
      invoice_type: "sale_return",
      party_id: "c1",
      party_name: "عميل أ",
      subtotal: 200,
      discount: 0,
      total: 200,
      paid_amount: 0,
      notes: null,
      ref_invoice_id: "A1",
      refund_kind: "cash",
      refund_cash: 200,
    },
    items: [{ product_id: "p1", product_name: "صنف", qty: 1, price: 200, unit: "قطعة", unit_factor: 1 }],
  }) as unknown as QueuedInvoice;

describe("مرتجع كاش أوفلاين = بعد المزامنة", () => {
  it("الفاتورة في الطابور بتحمل الكاش اللي رجع", () => {
    const [p] = pendingAsInvoices([queued()]);
    expect(p?.refund_kind).toBe("cash");
    expect(p?.refund_cash).toBe(200);
  });

  it("مفيش سند دفع بيتعمل من الجهاز للمرتجع (السيرفر بيكتبه لوحده)", () => {
    // لو الجهاز كتب سند كمان، القاعدة تبقى فيها سندين والرصيد يطلع أعلى بـ٢٠٠ بعد المزامنة.
    expect(pendingAsPayments([])).toEqual([]);
  });

  it("أوفلاين (٥٠٠ + ٧٠٠ − ٢٠٠ + كاش ٢٠٠ − ١٥٠) = بعد المزامنة (١٠٥٠)", () => {
    // أوفلاين: الفاتورة الأصلية + السند + المرتجع من الطابور، والكاش بيتضاف من الطابور
    const offline = devicePartyBalances({
      customers,
      suppliers: [],
      invoices: [sale, { ...ret, id: "L1" } as Invoice],
      payments: [receipt],
    }).get("customer:c1")! + 200;
    // بعد المزامنة: نفس المستندات + سند الصرف اللي السيرفر كتبه (amount = -refund → +refund على الرصيد)
    const refundVoucher = { id: "P2", party_type: "customer", party_id: "c1", amount: -200, direction: null } as unknown as Payment;
    const afterSync = devicePartyBalances({
      customers,
      suppliers: [],
      invoices: [sale, ret],
      payments: [receipt, refundVoucher],
    }).get("customer:c1")!;
    expect(offline).toBe(1050);
    expect(afterSync).toBe(1050);
    expect(afterSync).toBe(offline);
  });
});
