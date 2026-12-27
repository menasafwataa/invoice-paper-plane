import { describe, expect, it } from "vitest";
import { agingBuckets, displayedBalance, invoiceBalance, statementRows } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import { openingForPaper, paperAccountFor } from "./paper-account";
import type { Invoice, Payment } from "./types";

/**
 * **رقم واحد لكل حاجة — الحراس الأول (٢٨ ديسمبر ٢٠٢٦).**
 *
 * التستات دي بتقيس **أرقام** على fixture ثابت، مش نص كود: نفس المستند ونفس الطرف، وكل سطح
 * (تذكير واتساب، شاشة الفاتورة، الورق، الكشف) لازم يطلع نفس الرقم.
 */

const invoice = (over: Partial<Invoice> = {}): Invoice =>
  ({
    id: "i1",
    number: "1000",
    invoice_type: "credit_sale",
    subtotal: 1000,
    discount: 0,
    total: 1000,
    paid_amount: 500,
    party_id: "c1",
    party_name: "شنودة ادور",
    created_at: "2026-12-01T10:00:00+02:00",
    invoice_items: [],
    ...over,
  }) as Invoice;

const voucher = (over: Partial<Payment> = {}): Payment =>
  ({
    id: "p1",
    party_id: "c1",
    party_type: "customer",
    direction: "in",
    amount: 200,
    method: "نقدي",
    created_at: "2026-12-05T10:00:00+02:00",
    ...over,
  }) as Payment;

/** نفس المستند مرتين: نسخة الجهاز ونسخة السيرفر — معرّفين مختلفين ورقم واحد. */
const duplicated = [invoice({ id: "i1" }), invoice({ id: "i2" })];
const payments = [voucher()];

const deviceBalance = (invoices: Invoice[], pays: Payment[], opening = 0): number => {
  const map = devicePartyBalances({
    customers: [{ id: "c1", opening_balance: opening }],
    suppliers: [],
    invoices,
    payments: pays,
  });
  return displayedBalance({ map, withOpening: true }, "customer", "c1", opening, undefined);
};

describe("المبلغ اللي بيتطلب من العميل في التذكير", () => {
  /**
   * قبل الإصلاح: التذكير كان بياخد `agingBuckets().owed` = **٨٠٠** (المستند المكرر بيتحسب مرتين)،
   * والكشف وقايمة العملاء بيقولوا **٣٠٠**. الرسالة كانت بتخرج للعميل برقم مش بتاعه.
   */
  it("يساوي رصيد الكشف بالحرف، مش المستحق المحسوب من المستندات", () => {
    const balance = deviceBalance(duplicated, payments);
    const aging = agingBuckets("c1", 0, duplicated, payments, "customer");
    const closing = statementRows("c1", 0, duplicated, payments, "customer").at(-1)?.balance ?? 0;

    // الرقم اللي الرسالة بتبعته بعد الإصلاح.
    const reminder = Math.round(Math.max(balance, 0) * 100) / 100;

    expect(aging.owed).toBe(800); // العيب القديم، متسجل هنا كدليل
    expect(balance).toBe(300);
    expect(closing).toBe(300);
    expect(reminder).toBe(300);
  });

  it("عميل له رصيد دائن ما بيتبعتلوش مطالبة", () => {
    const balance = deviceBalance([invoice({ total: 100, paid_amount: 0 })], [voucher({ amount: 250 })]);
    expect(balance).toBe(-150);
    expect(Math.round(Math.max(balance, 0) * 100) / 100).toBe(0);
  });
});

describe("رصيد الفاتورة: الشاشة والورق", () => {
  /**
   * عميل مكتوب له افتتاحي ٥٠٠ على الجهاز ولسه ما اتبعتش، وفاتورة ٣٠٠.
   * قبل الإصلاح: الشاشة كانت بتاخد صف الطرف الخام (٠) ⇒ «الحساب السابق ٠ / الحالي ٣٠٠»،
   * والورق ٥٠٠/٨٠٠. بعد الإصلاح الاتنين ٥٠٠/٨٠٠.
   */
  const one = invoice({ id: "i9", number: "2000", total: 300, paid_amount: 0 });

  it("الافتتاحي المعلّق على الجهاز بيدخل في رقم الشاشة زي الورق", () => {
    const opening = openingForPaper(0, 500);
    expect(opening).toBe(500);

    const paper = paperAccountFor({
      invoice: one,
      partyType: "customer",
      openingBalance: opening,
      invoices: [one],
      payments: [],
    });
    const screen = invoiceBalance(one, opening, [one], [], "customer");

    expect(paper).not.toBeNull();
    expect(screen.previous).toBe(paper!.previous);
    expect(screen.current).toBe(paper!.current);
    expect(screen.current).toBe(800);
  });

  it("صف الطرف الخام لوحده بيدي رقم أقل — العيب القديم", () => {
    const screenBefore = invoiceBalance(one, 0, [one], [], "customer");
    expect(screenBefore.current).toBe(300);
  });
});
