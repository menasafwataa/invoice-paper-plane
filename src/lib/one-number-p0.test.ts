import { describe, expect, it } from "vitest";
import { agingBuckets, displayedBalance, invoiceBalance, statementRows } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import { openingForPaper, paperAccountFor } from "./paper-account";
import { inventoryValue } from "./inventory-source";
import { invoiceTotalMismatch, totalMismatchIssues, totalMismatchText } from "./invoice-total-check";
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

    /**
     * قبل ٢٨ ديسمبر ٢٠٢٦ كان الرقم **٨٠٠** (المستند المكرر بيتحسب مرتين) والرسالة بتخرج بيه.
     * الحراس هنا بيقفلوا الرقم الصح: لو رجع ٨٠٠ تاني، التست بيفشل.
     */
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

  it("صف الطرف الخام لوحده بيدي رقم أقل من الورق — وده اللي الشاشة كانت بتعرضه", () => {
    const screenBefore = invoiceBalance(one, 0, [one], [], "customer");
    const paper = paperAccountFor({
      invoice: one,
      partyType: "customer",
      openingBalance: openingForPaper(0, 500),
      invoices: [one],
      payments: [],
    });
    // مش رقم متوقع نحميه: الفرق نفسه هو اللي التست بيثبته (٣٠٠ مقابل ٨٠٠).
    expect(screenBefore.current).toBe(300);
    expect(screenBefore.current).not.toBe(paper!.current);
  });
});

describe("التحصيلات: الخانات تجمع على العنوان", () => {
  /**
   * نفس الـfixture: مستند بنسختين وسند ٢٠٠. العنوان (الرصيد) ٣٠٠، والخانات كانت بتجمع ٨٠٠ لأن
   * `agingBuckets` كانت بتمشي على كل نسخة. بعد إصلاح ٢٨ ديسمبر ٢٠٢٦ الخانات = ٣٠٠ = العنوان.
   */
  it("مجموع خانات ٣٠/٦٠/٩٠ = الرصيد اللي في العنوان", () => {
    const balance = deviceBalance(duplicated, payments);
    const aging = agingBuckets("c1", 0, duplicated, payments, "customer");
    const tiles = aging.d0_30 + aging.d31_60 + aging.d61_90 + aging.over90;
    expect(Math.round(tiles * 100) / 100).toBe(300);
    expect(aging.owed).toBe(300);
    expect(Math.round(balance * 100) / 100).toBe(300);
  });
});

describe("قيمة المخزون في واتساب = قيمة الشاشة", () => {
  /**
   * صنف ٥ قطع، سعره على الكارت صفر، وآخر فاتورة شراء بـ٤. الشاشة/الورق بيقيّموه ٢٠، والواتساب
   * كان بيجمع `qty × cost_price` = ٠ — رسالة للمحاسب برقم ناقص.
   */
  it("الصنف اللي سعره في فاتورة شراء بس داخل في الرقم", () => {
    const rows = [{ id: "p1", qty: 5, cost_price: 0, sale_price: 10 }] as never[];
    const fromInvoices = new Map<string, number>([["p1", 4]]);
    const shown = inventoryValue(rows as never, fromInvoices);
    expect(shown.cost).toBe(20);
    // الصيغة القديمة كانت `qty × cost_price` = ٠؛ الرقم ده مش متوقع هنا، التست بيمنعه.
    expect(shown.cost).not.toBe(5 * 0);
  });
});

describe("إجمالي الفاتورة: قراءة ومقارنة، مش تصحيح", () => {
  /**
   * `save_invoice` بيعيد حساب الإجمالي ويكتب رقمه. التست بيثبت إن الفرق **بيتبلّغ عنه**،
   * وإن الفرق أقل من قرش (تقريب) ما بيتبلّغش عنه.
   */
  it("فرق قرش في الإجمالي بيتبلّغ بالرقمين", () => {
    const sent = { subtotal: 1000, discount: 50, total: 980 };
    const stored = { subtotal: 1000, discount: 50, total: 979.99 };
    const m = invoiceTotalMismatch(sent, stored);
    expect(m).not.toBeNull();
    expect(m!.field).toBe("total");
    expect(m!.sent).toBe(980);
    expect(m!.stored).toBe(979.99);
    expect(m!.difference).toBe(-0.01);
    expect(totalMismatchText(m!)).toContain("980");
    expect(totalMismatchText(m!)).toContain("979.99");
  });

  it("نفس الرقم ⇒ مفيش بلاغ", () => {
    expect(invoiceTotalMismatch({ total: 980 }, { total: 980 })).toBeNull();
    expect(invoiceTotalMismatch({ total: 980 }, { total: 980.004 })).toBeNull();
  });
});

describe("بلاغ الإجمالي بيبان في «فحص الأرصدة»", () => {
  it("سطر السجل بيتحوّل لسؤال في الفحص بالرقمين", () => {
    const issues = totalMismatchIssues([
      { id: 1, entity_label: "00042", note: "إجمالي الفاتورة اختلف بعد الحفظ — الإجمالي: اتبعت 980 — القاعدة شايلة 979.99 (فرق -0.01)", created_at: "2026-12-28T01:00:00Z" },
      { id: 2, entity_label: "00043", note: "حفظ عادي" },
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0].kind).toBe("invoice-total-mismatch");
    expect(issues[0].title).toContain("00042");
    expect(issues[0].detail).toContain("979.99");
  });
});
