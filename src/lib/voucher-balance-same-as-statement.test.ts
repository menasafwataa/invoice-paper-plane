import { describe, expect, it } from "vitest";
import { statementInvoicesFor } from "./statement-docs";
import { applyQueuedInvoiceWrites } from "./pending";
import { voucherBalanceAfter } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **عيب ٣٦١: السند والكشف برقمين لنفس الحساب** (٢٤ ديسمبر ٢٠٢٦).
 *
 * سند `RC-00002` طبع «قبل ٥٠٨ · بعد ٤٩٨»، والكشف «٥٢٨ ← ٥١٨» — فرق ٢٠ = مرتجع البيع `00003`.
 * السبب: السند كان بيقرا صفوف الطرف من السيرفر + الطابور، والكشف بيقرا `statementInvoicesFor`
 * (صفوف الطرف **وقايمة الشركة**) ثم الطابور فوقها. الحارس ده بيثبت إن المرتجع اللي في القايمة
 * الكبيرة بيدخل حساب السند زي الكشف بالظبط.
 */
const PARTY = "c-1";

function inv(id: string, type: string, total: number, paid = 0): Invoice {
  return { id, number: id, invoice_type: type, party_id: PARTY, party_name: "سعيد فتحي", total, paid_amount: paid, created_at: `2026-12-2${id.slice(-1)}T09:00:00.000Z` } as unknown as Invoice;
}

const sale = inv("inv-1", "credit_sale", 528);
const saleReturn = inv("inv-3", "sale_return", 20);
const receipt: Payment = { id: "pay-2", party_id: PARTY, party_type: "customer", direction: "in", amount: 10, created_at: "2026-12-24T09:00:00.000Z" } as unknown as Payment;

describe("رصيد السند = رصيد الكشف", () => {
  it("مرتجع في قايمة الشركة بيدخل حساب السند", () => {
    const ownRows: Invoice[] = [sale]; // صفوف الطرف من السيرفر: الفاتورة بس
    const companyRows: Invoice[] = [sale, saleReturn];
    const invoices = applyQueuedInvoiceWrites(statementInvoicesFor(ownRows, companyRows, PARTY), [], []).filter((i) => i.party_id === PARTY);
    const party = { id: PARTY, opening_balance: 0 };
    const after = voucherBalanceAfter(party, invoices, [receipt], "customer", "pay-2");
    // ٥٢٨ − ٢٠ (مرتجع) − ١٠ (السند) = ٤٩٨ — نفس رقم الكشف، مش ٥١٨.
    expect(after).toBe(498);
  });

  it("من غير المرتجع (الحالة القديمة) الرقم يختلف — ده العيب نفسه", () => {
    const party = { id: PARTY, opening_balance: 0 };
    const after = voucherBalanceAfter(party, [sale], [receipt], "customer", "pay-2");
    expect(after).toBe(518);
  });
});
