import { describe, expect, it } from "vitest";
import { partyBalanceMapOf } from "./pending";
import type { Invoice, Party, Payment } from "./types";

/**
 * **سند القبض في المسار اللي الشاشة بتقرا منه** (٢٢ ديسمبر ٢٠٢٦، مينا: «سند القبض مش بيأثر على رصيد
 * العميل»). الاختبار بيمشي على `partyBalanceMapOf` — نفس الدالة اللي شاشة العميل وكشف الحساب
 * بياخدوا منها الرقم — مش على حساب مكتوب هنا.
 *
 * عميل عليه ١٠٠٠، بيدفع ٣٠٠ بسند قبض. الرصيد لازم يبقى ٧٠٠، سواء السند على السيرفر ولا في الطابور.
 */
const customer = { id: "c1", name: "عميل", opening_balance: 0 } as unknown as Party;

const sale = {
  id: "i1",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 0,
  party_id: "c1",
  created_at: "2026-12-20T10:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

const receipt = {
  id: "p1",
  party_type: "customer",
  party_id: "c1",
  amount: 300,
  direction: "in",
  created_at: "2026-12-21T10:00:00Z",
} as unknown as Payment;

function balanceWith(payments: Payment[], writes: unknown[] = [], localPayments: Payment[] = []): number | undefined {
  const view = partyBalanceMapOf({
    server: { rows: [], withOpening: true } as never,
    serverInvoices: [sale],
    serverPayments: payments,
    customers: [customer],
    suppliers: [],
    counts: null,
    queue: [],
    writes: writes as never,
    localPayments,
  });
  return view.map.get("customer:c1");
}

describe("سند القبض في رصيد العميل", () => {
  it("السند على السيرفر: ١٠٠٠ − ٣٠٠ = ٧٠٠", () => {
    expect(balanceWith([receipt])).toBe(700);
  });

  it("السند لسه في الطابور (اتكتب على الجهاز ولسه ما اترفعش): برضه ٧٠٠", () => {
    const queued = { qid: "W1", clientId: "p1", op: "payment", createdAt: 2, attempts: 0, args: { party_type: "customer", party_id: "c1", party_name: "عميل", amount: 300, direction: "in" } };
    expect(balanceWith([], [queued])).toBe(700);
  });

  it("السند مكتوب على الجهاز بس (localPayments): برضه ٧٠٠", () => {
    expect(balanceWith([], [], [receipt])).toBe(700);
  });

  it("السند في الطابور ومعاه نسخة على الجهاز: بيتحسب مرة واحدة", () => {
    const queued = { qid: "W1", clientId: "p1", op: "payment", createdAt: 2, attempts: 0, args: { party_type: "customer", party_id: "c1", party_name: "عميل", amount: 300, direction: "in" } };
    expect(balanceWith([], [queued], [receipt])).toBe(700);
  });
});
