import { describe, expect, it, vi } from "vitest";

// The statement reads the party's own list and the queue; neither needs a server in this test.
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: null } }) } } }));

import { statementInRange, statementRows } from "./accounting";
import { applyQueuedPaymentWrites, mergePayments } from "./pending";
import type { QueuedWrite } from "./write-queue";
import type { Invoice, Payment } from "./types";

/**
 * The scenario Mena reported on 11 December 2026, first to last:
 *
 *   فاتورة آجل ١٠٠٠ ← الرصيد ١٢٥٠ (مع رصيد افتتاحي ٢٥٠) ← سند قبض ٢٥٠ ← الكشف لازم يبقى ١٠٠٠
 *   في نفس اللحظة، من غير إعادة تحميل، والسند يبان كسطر.
 *
 * The statement works out the balance from the rows on the device: the party's invoices, and the
 * party's vouchers as the server has them plus what the queue still holds. A receipt taken in the
 * shop is queued first and reaches the server later, so the balance has to move on the row the
 * device is holding, not on the server's copy.
 */

const invoice: Invoice = {
  id: "inv-1",
  number: 1,
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "أحمد",
  total: 1000,
  paid_amount: 0,
  discount: 0,
  extra_total: 0,
  subtotal: 1000,
  created_at: "2026-12-10T09:00:00.000Z",
  stock_applied: true,
  invoice_items: [],
} as unknown as Invoice;

const receipt: QueuedWrite = {
  op: "payment",
  qid: "W-1",
  clientId: "pay-1",
  createdAt: Date.parse("2026-12-11T12:00:00.000Z"),
  attempts: 0,
  args: {
    party_type: "customer",
    party_id: "c1",
    party_name: "أحمد",
    amount: 250,
    // The normal direction is not sent at all: the database fills it, and a build that is queued
    // before the column exists must not carry it either.
    notes: null,
    method: "نقدي",
    reference: null,
    group_id: null,
    invoice_id: null,
  },
} as QueuedWrite;

const balanceOf = (payments: Payment[]) => {
  const rows = statementInRange(statementRows("c1", 250, [invoice], payments, "customer", []), "", "");
  return { balance: rows.at(-1)?.balance ?? 0, rows };
};

describe("a receipt taken in the shop moves the statement at once", () => {
  it("reads 1000 with the voucher as a row, before the server has it", () => {
    // The party's list on the device is what the server returned last: no receipt in it.
    const onDevice: Payment[] = [];
    const payments = applyQueuedPaymentWrites(onDevice, [receipt]);

    const { balance, rows } = balanceOf(payments);

    // 250 opening + 1000 invoice - 250 receipt.
    expect(balance).toBe(1000);
    expect(rows.filter((r) => r.paymentId === "pay-1")).toHaveLength(1);
  });

  it("keeps the same 1000 and the same row while the queue hands the receipt to the server", () => {
    // The queue entry is cleared the moment the write lands, and the party's list is read again
    // after that: on a weak link the read answers from the copy from before the receipt.
    const staleCopy: Payment[] = [];
    const landed = { ...receipt.args, id: "pay-1", created_at: new Date(receipt.createdAt).toISOString(), branch_id: null } as unknown as Payment;

    const whileSending = balanceOf(applyQueuedPaymentWrites(staleCopy, [receipt]));
    const afterLanding = balanceOf(applyQueuedPaymentWrites(mergePayments(staleCopy, [landed]), []));

    expect(whileSending.balance).toBe(1000);
    expect(afterLanding.balance).toBe(1000);
    expect(afterLanding.rows.filter((r) => r.paymentId === "pay-1")).toHaveLength(1);
  });

  it("counts the receipt once when it is in the queue and in the server copy together", () => {
    const landed = { ...receipt.args, id: "pay-1", created_at: new Date(receipt.createdAt).toISOString(), branch_id: null } as unknown as Payment;
    const both = applyQueuedPaymentWrites(mergePayments([], [landed]), [receipt]);
    expect(both.filter((p) => p.id === "pay-1")).toHaveLength(1);
    expect(balanceOf(both).balance).toBe(1000);
  });

  it("shows a refund on the other side and leaves the balance alone until it is there", () => {
    const refund = { ...receipt, qid: "W-2", clientId: "pay-2", args: { ...receipt.args, amount: 100, direction: "out" } } as QueuedWrite;
    const { balance } = balanceOf(applyQueuedPaymentWrites([], [refund]));
    expect(balance).toBe(1350);
  });
});
