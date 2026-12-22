import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import type { Invoice, Payment } from "./types";

/**
 * **الكشف والكارت رقم واحد** (٢٢ ديسمبر ٢٠٢٦، مينا: «سند القبض مش بيأثر على رصيد العميل»).
 *
 * السند كان بيتكتب في نسخة سندات الطرف **بس لو كانت موجودة**، فعميل عمره ما اتفتح كشفه كانت سنداته
 * ما تظهرش في كشفه: الكارت يقول ٧٠٠ والكشف يقول ١٠٠٠. الاختبار بيثبت إن السند لما يوصل للكشف من نفس
 * مصدر الكارت، الرقمين يبقوا واحد.
 */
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

const cardBalance = (payments: Payment[]): number =>
  devicePartyBalances({ customers: [{ id: "c1", opening_balance: 0 } as never], suppliers: [], invoices: [sale], payments }).get("customer:c1") ?? 0;

const statementBalance = (payments: Payment[]): number => {
  const rows = statementRows("c1", 0, [sale], payments, "customer", []);
  return rows.length ? rows[rows.length - 1]!.balance : 0;
};

describe("سند القبض في الكشف والكارت", () => {
  it("لما السند يوصل للكشف: الكشف ٧٠٠ والكارت ٧٠٠", () => {
    expect(statementBalance([receipt])).toBe(700);
    expect(cardBalance([receipt])).toBe(700);
    expect(statementBalance([receipt])).toBe(cardBalance([receipt]));
  });

  it("السند الغايب من الكشف هو بالظبط العيب: الكشف ١٠٠٠ والكارت ٧٠٠", () => {
    expect(statementBalance([])).toBe(1000);
    expect(cardBalance([receipt])).toBe(700);
  });

  it("سند مستقل بلا فاتورة (دفعة على الحساب) بيتحسب برضه", () => {
    const loose = { ...receipt, id: "p2", invoice_id: null } as unknown as Payment;
    expect(statementBalance([loose])).toBe(700);
    expect(cardBalance([loose])).toBe(700);
  });
});
