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
    /**
     * **المرتجع بقى سطرين، والمجموع صفر** (٣١ ديسمبر ٢٠٢٦): الكشف بيعرض المرتجع دائن ٢٠٠ **و**رد
     * الكاش مدين ٢٠٠ كسطرين على نفس المستند — بدل سطر واحد صفره ٠. اللي الحارس بيحرسه ما اتغيّرش:
     * **المرتجع اللي رجّع كاشه ما بيغيّرش الرصيد**، ورد الكاش باين مرة واحدة.
     */
    const retRows = rows.filter((r) => r.invoiceId === "ret-1");
    expect(retRows.reduce((s, r) => s + (r.debit || 0) - (r.credit || 0), 0)).toBe(0);
    expect(retRows.filter((r) => (r.credit || 0) > 0)).toHaveLength(1);
    expect(retRows.filter((r) => (r.debit || 0) > 0)).toHaveLength(1);
  });

  it("تقادم الأرصدة بيجمع ٥٠٠", () => {
    const buckets = agingBuckets(P, 0, invoices, [voucher], "customer", new Date("2026-12-20T00:00:00.000Z"));
    expect(buckets.owed).toBe(500);
  });

  it("بلوك الرصيد: مرتجع رجّع كاشه كله ما بيغيّرش الرصيد", () => {
    /**
     * **البلوك بقى يقول رصيد الطرف بعد كل مستنداته** (٣١ ديسمبر ٢٠٢٦): الرقم اتغيّر من ٦٠٠ لـ٥٠٠
     * لأن البلوك بقى يحسب سند القبض (١٠٠) كمان — وهو نفس اللي `partyBalance` وتقادم الأرصدة بيقولوه
     * (٥٠٠، والتستين اللي فوق خضر). اللي الحارس بيحرسه ما اتغيّرش: **المرتجع اللي رجّع كاشه أثره صفر**.
     */
    const block = invoiceBalance(saleReturn, 0, invoices, [voucher], "customer");
    expect(block.effect).toBe(0);
    expect(block.current).toBe(partyBalance(P, 0, invoices, [voucher], "customer"));
    expect(block.current).toBe(500);
  });

  it("مرتجع إشعار دائن (من غير كاش) بينزّل الرصيد ٢٠٠", () => {
    const note = { ...saleReturn, refund_cash: 0 } as unknown as Invoice;
    const block = invoiceBalance(note, 0, [sale, note], [voucher], "customer");
    // إشعار دائن بلا كاش: أثره ‎-٢٠٠‎ بالظبط، والرصيد ٦٠٠ − ٢٠٠ − ١٠٠ (السند) = ٣٠٠.
    expect(block.effect).toBe(-200);
    expect(block.current).toBe(300);
  });
});
