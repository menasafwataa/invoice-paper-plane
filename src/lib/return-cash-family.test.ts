import { describe, expect, it } from "vitest";
import { agingBuckets, invoiceBalance, statementRows } from './accounting';
import { partyBalance } from './party-balance-reference';
import type { Invoice, Payment } from "./types";

/**
 * المرتجع المدفوع كاش بيتخصم بقيمته **ناقص الكاش اللي رجع** — في كل شاشة (٢٠ ديسمبر ٢٠٢٦).
 *
 * فاتورة آجل ١٠٠٠ مدفوع ٤٠٠، مرتجع ٢٠٠ «رجّعت الكاش للعميل»، سند قبض ١٠٠ ⇒ الباقي **٥٠٠**.
 * قبل الإصلاح: كشف الحساب وتقادم الأرصدة وآجل مستحق كانوا بياخدوا `total` لوحده فيطلّعوا ٣٠٠،
 * وبلوك الرصيد على الفاتورة كان بيطلّع ٥٠٠. رقمين لحساب واحد.
 */
const P = "party-1";
const at = (d: string) => `${d}T12:00:00.000Z`;

const sale = {
  id: "inv-1",
  number: 1,
  party_id: P,
  party_type: "customer",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 400,
  refund_cash: null,
  created_at: at("2026-12-01"),
} as unknown as Invoice;

const saleReturn = {
  id: "ret-1",
  number: 2,
  party_id: P,
  party_type: "customer",
  invoice_type: "sale_return",
  total: 200,
  paid_amount: 0,
  refund_cash: 200,
  created_at: at("2026-12-05"),
} as unknown as Invoice;

const voucher = {
  id: "pay-1",
  party_id: P,
  party_type: "customer",
  direction: "in",
  amount: 100,
  created_at: at("2026-12-06"),
} as unknown as Payment;

const invoices = [sale, saleReturn];

describe("مرتجع رجّع الكاش", () => {
  it("رصيد الطرف = ٥٠٠", () => {
    expect(partyBalance(P, 0, invoices, [voucher], "customer")).toBe(500);
  });

  it("كشف الحساب بيقفل على ٥٠٠ (المرتجع دائن ٢٠٠ − ٢٠٠ كاش = ٠)", () => {
    const rows = statementRows(P, 0, invoices, [voucher], "customer", []);
    const closing = rows.filter((r) => !r.info).reduce((s, r) => s + (r.debit || 0) - (r.credit || 0), 0);
    expect(closing).toBe(500);
    const ret = rows.find((r) => r.invoiceId === "ret-1");
    expect(ret?.credit).toBe(0);
  });

  it("تقادم الأرصدة بيجمع ٥٠٠", () => {
    const buckets = agingBuckets(P, 0, invoices, [voucher], "customer", new Date("2026-12-20T00:00:00.000Z"));
    expect(buckets.owed).toBe(500);
  });

  it("بلوك الرصيد: مرتجع رجّع كاشه كله ما بيغيّرش الرصيد (٦٠٠)", () => {
    const block = invoiceBalance(saleReturn, 0, invoices, [voucher], "customer");
    expect(block.current).toBe(600);
  });

  it("مرتجع إشعار دائن (من غير كاش) بينزّل الرصيد ٢٠٠", () => {
    const note = { ...saleReturn, refund_cash: 0 } as unknown as Invoice;
    const block = invoiceBalance(note, 0, [sale, note], [voucher], "customer");
    expect(block.current).toBe(400);
  });
});
