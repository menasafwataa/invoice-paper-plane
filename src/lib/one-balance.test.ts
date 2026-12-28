import { describe, expect, it } from "vitest";
import { invoiceBalance, partyBalanceMap, statementRows } from './accounting';
import { partyBalance } from './party-balance-reference';
import type { Invoice, Payment } from "./types";

/**
 * **رقم واحد للطرف في كل شاشة** (٢٠ ديسمبر ٢٠٢٦، مينا: «في كشف الحساب الإجمالي ٣٠٠٠، وفي الفاتورة
 * الباقي ٢٨٠٠»).
 *
 * الحارس ده بيقارن أربع صيغ على نفس البيانات: كشف الحساب (آخر سطر) · الفاتورة (الرصيد الحالي) ·
 * كارت العميل (partyBalance) · قايمة العملاء (partyBalanceMap). أي فرق قرش = فشل.
 */
const cents = (n: number) => Math.round(n * 100) / 100;
const OPENING = 3200;
const PARTY = "party-1";

const sale = (total: number, paid: number) =>
  ({ id: "inv-1", number: "10759", invoice_type: "credit_sale", party_id: PARTY, party_name: "محمد الصيري قانون", total, paid_amount: paid, created_at: "2026-12-20T11:25:00.000Z" }) as unknown as Invoice;
const ret = (total: number, cashBack: number) =>
  ({ id: "inv-2", number: "10759", invoice_type: "sale_return", party_id: PARTY, party_name: "محمد الصيري قانون", total, paid_amount: 0, refund_cash: cashBack, ref_invoice_id: "inv-1", created_at: "2026-12-20T11:59:00.000Z" }) as unknown as Invoice;
const voucher = (amount: number) =>
  ({ id: "pay-1", party_id: PARTY, party_type: "customer", direction: "in", amount, created_at: "2026-12-20T12:10:00.000Z", method: "نقدي" }) as unknown as Payment;

function four(invoices: Invoice[], payments: Payment[]) {
  const fromStatement = statementRows(PARTY, OPENING, invoices, payments, "customer");
  const lastRow = [...fromStatement].reverse().find((r) => !r.info);
  const lastInvoice = [...invoices].sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1)!;
  return {
    statement: cents(Number(lastRow?.balance ?? 0)),
    invoice: cents(invoiceBalance(lastInvoice, OPENING, invoices, payments, "customer").current),
    card: cents(partyBalance(PARTY, OPENING, invoices, payments, "customer")),
    list: cents((partyBalanceMap(invoices, payments).get(`customer:${PARTY}`) ?? 0) + OPENING),
  };
}

describe("نفس الطرف، نفس الرقم، في الأربع شاشات", () => {
  it("حالة مينا: آجل ٣٤٢٠ مدفوع ٣٠٠٠ + مرتجع ١٠٠", () => {
    const invoices = [sale(3420, 3000), ret(100, 0)];
    const out = four(invoices, []);
    expect(new Set(Object.values(out)).size).toBe(1);
    expect(out.card).toBe(3520); // 3200 + 420 − 100
  });

  it("مرتجع رجّع كاش: الأربعة بيتفقوا على نفس الأثر", () => {
    const invoices = [sale(3420, 3000), ret(100, 100)];
    const out = four(invoices, []);
    expect(new Set(Object.values(out)).size).toBe(1);
  });

  it("مع سند قبض كمان", () => {
    const invoices = [sale(3420, 3000), ret(100, 0)];
    const payments = [voucher(320)];
    const out = four(invoices, payments);
    /**
     * الفاتورة بتحسب «الرصيد بعدها هي» — فسند بعدها بيخلي رقمها يختلف عن رصيد الطرف دلوقتي، وده
     * صح. المقارنة اللي لازم تتطابق: كشف الحساب = الكارت = القايمة، والفاتورة كمان لو مفيش حركة بعدها.
     */
    expect(out.statement).toBe(out.card);
    expect(out.card).toBe(out.list);
    expect(out.card).toBe(3200); // 3520 − 320 سند قبض
  });

  it("نسختين لنفس المستند (نسخة الجهاز + نسخة السيرفر) ما بيتحسبوش مرتين", () => {
    // نفس المرتجع بمعرّفين مختلفين: القديم بقطعة (٥٠) والجديد بقطعتين (١٠٠).
    const stale = { ...ret(50, 0), id: "L-local-1", number: "10759" } as unknown as Invoice;
    const fresh = ret(100, 0);
    const out = four([sale(3420, 3000), stale, fresh], []);
    expect(out.statement).toBe(out.card);
    expect(out.card).toBe(out.list);
    expect(out.invoice).toBe(3520);
    // الحساب السابق للمرتجع = ٣٦٢٠ (مش ٣٥٧٠) والحالي = ٣٥٢٠.
    const bal = invoiceBalance(fresh, OPENING, [sale(3420, 3000), stale, fresh], [], "customer");
    expect(cents(bal.previous)).toBe(3620);
    expect(cents(bal.current)).toBe(3520);
  });
});
