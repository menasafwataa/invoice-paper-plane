import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { paymentSideOf } from "./balance-keys";

/**
 * **٤٤١: المدفوع مع الفاتورة لازم يبان في الكشف** (٢٩ ديسمبر ٢٠٢٦).
 *
 * المقاس على جهاز مينا: فاتورة L-CR-16720 للعميل محمود فؤاد — رصيد سابق ٧٧٥٫٠٢، الفاتورة ١٬٥٨٥،
 * مدفوع معاها ١٬٨٦٠٫٠٢ (زيادة ٢٧٥٫٠٢). شاشة الفاتورة قالت «الرصيد بعد الفاتورة = ٥٠٠» (صح)، وكشف
 * الحساب قال ٢٬٣٦٠٫٠٢ (غلط) — سطر المدفوع ماكانش موجود خالص.
 *
 * السبب: الكشف كان بيطابق السند بـ`p.party_type !== partyType` (مساواة صارمة)، والرصيد
 * (`devicePartyBalances`) بيطابق بـ`party_type === "supplier" ? supplier : customer` — فسند اتسجل
 * على الجهاز بـ`party_type = null` بيتحسب في الرصيد وما بيظهرش في الكشف. رقمين لنفس الحساب.
 *
 * القاعدة بعد الإصلاح: **وجه السند من نفس دالة الرصيد** (`paymentSideOf`) — `party_id` بيحدد الطرف.
 */
const party = { id: "p1", name: "محمود فؤاد" };
const invoice = (over: Record<string, unknown> = {}) =>
  ({
    id: "inv1",
    party_id: "p1",
    invoice_type: "credit_sale",
    number: "L-CR-16720",
    total: 1585,
    paid_amount: 0,
    paid_parts: null,
    created_at: "2026-12-27T11:53:11.667Z",
    ...over,
  }) as never;
const payment = (over: Record<string, unknown> = {}) =>
  ({
    id: "pay1",
    party_id: "p1",
    party_type: null,
    direction: "in",
    amount: 1860.02,
    created_at: "2026-12-27T11:53:11.667Z",
    ...over,
  }) as never;

const closing = (rows: Array<{ balance: number }>) => rows[rows.length - 1]?.balance ?? 0;

describe("كشف الحساب: المدفوع مع الفاتورة", () => {
  it("سند بـparty_type = null بيتحسب في الكشف زي الرصيد", () => {
    const rows = statementRows("p1", 775.02, [invoice()], [payment()], "customer");
    const voucher = rows.find((r) => r.paymentId === "pay1");
    expect(voucher).toBeTruthy();
    expect(voucher?.credit).toBe(1860.02);
  });

  it("الرصيد النهائي = رصيد سابق + فاتورة − مدفوع = ٥٠٠ (زي شاشة الفاتورة)", () => {
    const rows = statementRows("p1", 775.02, [invoice()], [payment()], "customer");
    expect(closing(rows)).toBeCloseTo(500, 2);
  });

  it("سند مورد ما بيظهرش في كشف العميل", () => {
    const rows = statementRows("p1", 775.02, [invoice()], [payment({ party_type: "supplier" })], "customer");
    expect(rows.find((r) => r.paymentId === "pay1")).toBeFalsy();
  });

  it("الفاتورة اللي مدفوعة بالكامل على صفها (paid_amount) لسه سطر لوحدها — من غير تكرار", () => {
    const rows = statementRows("p1", 0, [invoice({ paid_amount: 1585 })], [], "customer");
    expect(rows.filter((r) => r.invoiceId === "inv1").length).toBe(2); // الفاتورة + «مدفوع مع الفاتورة»
    expect(closing(rows)).toBeCloseTo(0, 2);
  });

  it("مرتجع بكاش: سطرين، والمجموع زي صافي المرتجع", () => {
    const rows = statementRows(
      "p1",
      1000,
      [invoice({ id: "inv2", invoice_type: "sale_return", total: 200, refund_cash: 200, number: "L-SR-1" })],
      [],
      "customer",
    );
    // المرتجع بيتفصّل سطرين على الأقل (المرتجع + الكاش اللي رجع)، والرصيد ما بيتغيّرش.
    expect(rows.filter((r) => r.invoiceId === "inv2").length).toBeGreaterThanOrEqual(2);
    expect(closing(rows)).toBeCloseTo(1000, 2);
  });
});

describe("paymentSideOf", () => {
  it("null/فاضي = عميل، و«supplier» = مورد — نفس قاعدة الرصيد", () => {
    expect(paymentSideOf({ party_type: null })).toBe("customer");
    expect(paymentSideOf({})).toBe("customer");
    expect(paymentSideOf({ party_type: "customer" })).toBe("customer");
    expect(paymentSideOf({ party_type: "supplier" })).toBe("supplier");
  });
});

/**
 * **حقل `paid_amount` مش مصدر المدفوع لما فيه سند** (٢٩ ديسمبر ٢٠٢٦): في نسخة مينا ٢٣ فاتورة عليها
 * `payment_recorded: true` و٨ منهم `paid_amount = 0` مع إن الدفع اتسجل. الكشف كان بيقرا الحقل.
 */
describe("سند مربوط بالفاتورة vs paid_amount", () => {
  it("paid_amount = 0 وسند مربوط ⇒ المال يتحسب مرة واحدة من السند", () => {
    const rows = statementRows(
      "p1",
      0,
      [invoice({ paid_amount: 0, payment_recorded: true })],
      [payment({ party_type: null, invoice_id: "inv1", amount: 1860.02 })],
      "customer",
    );
    // سطر الفاتورة + سطر السند بس — مفيش سطر «مدفوع مع الفاتورة» ب٠ أو بالضعف.
    expect(rows.filter((r) => r.invoiceId === "inv1").length).toBe(1);
    expect(closing(rows)).toBeCloseTo(1585 - 1860.02, 2);
  });

  it("سند مربوط + paid_amount مكتوب ⇒ ما بيتحسبش مرتين", () => {
    const rows = statementRows(
      "p1",
      0,
      [invoice({ paid_amount: 1585, payment_recorded: true })],
      [payment({ party_type: null, invoice_id: "inv1", amount: 1585 })],
      "customer",
    );
    expect(closing(rows)).toBeCloseTo(0, 2);
  });

  it("مفيش سند ⇒ الحقل هو المدفوع زي الأول (مستندات قديمة)", () => {
    const rows = statementRows("p1", 0, [invoice({ paid_amount: 1585, payment_recorded: true })], [], "customer");
    expect(closing(rows)).toBeCloseTo(0, 2);
  });
});

/**
 * **السند المربوط بالفاتورة بيخص الطرف حتى لو `party_id` مش مكتوب** (٢٩ ديسمبر ٢٠٢٦، ٤٤١):
 * شاشة الفاتورة بتحسب المدفوع بـ`linkedPaidToInvoice` اللي بتقرا `invoice_id` بس.
 */
describe("سند مربوط بالفاتورة بـparty_id فاضي", () => {
  it("بيظهر في كشف صاحب الفاتورة — نفس رقم شاشة الفاتورة", () => {
    const rows = statementRows(
      "p1",
      775.02,
      [invoice()],
      [payment({ party_id: null, party_type: null, invoice_id: "inv1", amount: 1860.02 })],
      "customer",
    );
    const voucher = rows.find((r) => r.paymentId === "pay1");
    expect(voucher?.credit).toBe(1860.02);
    expect(closing(rows)).toBeCloseTo(500, 2);
  });

  it("سند مربوط بفاتورة طرف تاني ما بيظهرش في الكشف ده", () => {
    const rows = statementRows(
      "p1",
      0,
      [invoice()],
      [payment({ party_id: null, party_type: null, invoice_id: "other-invoice", amount: 999 })],
      "customer",
    );
    expect(rows.find((r) => r.paymentId === "pay1")).toBeFalsy();
  });
});
