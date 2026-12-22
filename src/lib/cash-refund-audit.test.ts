import { describe, expect, it } from "vitest";
import { cashRefundCases } from "./cash-refund-audit";
import type { Invoice, Party, Payment } from "./types";

const customer = { id: "c1", name: "اسلام", opening_balance: 0 } as unknown as Party;
const sale = { id: "i1", number: 10, party_id: "c1", party_name: "اسلام", invoice_type: "credit_sale", total: 1000, paid_amount: 0, created_at: "2026-12-01T10:00:00Z" } as unknown as Invoice;
const ret = { id: "r1", number: 11, party_id: "c1", party_name: "اسلام", invoice_type: "sale_return", total: 200, refund_kind: "cash", refund_cash: 200, ref_invoice_id: "i1", created_at: "2026-12-05T10:00:00Z" } as unknown as Invoice;
// السند اللي السيرفر بيكتبه: -200 بدون اتجاه => trigger يحطها 'in' للعميل
const refundPay = { id: "p1", party_type: "customer", party_id: "c1", party_name: "اسلام", amount: -200, direction: "in", created_at: "2026-12-05T10:00:00Z" } as unknown as Payment;

describe("تشخيص مرتجعات الكاش", () => {
  it("بيكشف الحالة والفرق", () => {
    const out = cashRefundCases({ invoices: [sale, ret], payments: [refundPay], customers: [customer] });
    expect(out.rows).toHaveLength(1);
    const row = out.rows[0]!;
    expect(row.cash).toBe(200);
    // اليوم: 1000 + 0 + 200 = 1200 (الغلط)، والصح 800
    expect(row.today).toBe(1200);
    expect(row.correct).toBe(800);
    expect(row.diff).toBe(-400);
  });

  it("مرتجع من غير كاش ما بيدخلش التقرير", () => {
    const account = { ...ret, id: "r2", refund_kind: "account", refund_cash: 0 } as unknown as Invoice;
    const out = cashRefundCases({ invoices: [sale, account], payments: [], customers: [customer] });
    expect(out.rows).toEqual([]);
  });
});
