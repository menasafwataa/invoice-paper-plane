import { describe, expect, it } from "vitest";
import { paidAmountOnSave } from "./invoice-edit-save";
import { invoiceEffect, paidOnInvoice, statementRows } from "./accounting";
import type { Invoice } from "./types";

/**
 * **المدفوع ما يتصفّرش في التعديل، والنقدي مدفوع بالكامل** (٢٩ ديسمبر ٢٠٢٦).
 *
 * مينا، على جهازه: عدّل فاتورة، البرنامج قال «اتحفظت» والحساب طلع صح، وبعد ما خرج ودخل تاني رجعت
 * المديونية زي ما كانت. والسبب في الكود: `paidAmountOnSave` في مسار التجميد كان بيرجّع
 * `Number(editing.paid_amount) || 0` — يعني **صفر** على فاتورة نقدي مستوردة مالهاش `payment_recorded`،
 * مع إن القارئ (`paidOnInvoice`) بيحسبها مدفوعة بالإجمالي.
 *
 * الرقم المرجعي (ورق محمود فؤاد، L-CR-16720): ٧٧٥٫٠٢ سابق + ١٬٥٨٥٫٠٠ فاتورة − ١٬٨٦٠٫٠٢ مدفوع
 * = **٥٠٠٫٠٠**.
 */

const inv = (o: Record<string, unknown>) => o as unknown as Invoice;

describe("التجميد بياخد رقم القارئ، مش العمود الخام", () => {
  it("٤٥ ← ٧٢٠ (ق-05074): المدفوع يفضل ٤٥", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { paid_amount: 45, invoice_type: "credit_sale" },
        editingTotal: 45,
        total: 720,
        paidNow: 720,
        freezePaid: true,
      }),
    ).toBe(45);
  });

  it("٦٬٨٨٧ ← ٤٨٠ (L-CR-16729): المدفوع يفضل ٦٬٨٨٧", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { paid_amount: 6887, invoice_type: "cash_sale" },
        editingTotal: 6887,
        total: 480,
        paidNow: 480,
        freezePaid: true,
      }),
    ).toBe(6887);
  });

  it("فاتورة نقدي مستوردة مدفوعة ٠: التجميد ما يصفّرهاش — القارئ بيحسبها مدفوعة بالإجمالي", () => {
    // ده بالظبط اللي كان بيحوّل كل فاتورة نقدي مستوردة لمديونية كاملة.
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { paid_amount: 0, invoice_type: "cash_sale" },
        editingTotal: 6887,
        total: 6887,
        paidNow: 0,
        freezePaid: true,
      }),
    ).toBe(6887);
  });

  it("فاتورة آجل مستوردة مدفوعة ١٬٨٦٠٫٠٢: التعديل ما يلمسش المدفوع", () => {
    expect(
      paidAmountOnSave({
        isReturn: false,
        editing: { paid_amount: 1860.02, invoice_type: "credit_sale", payment_recorded: true },
        editingTotal: 1585,
        total: 1585,
        paidNow: 0,
        freezePaid: true,
      }),
    ).toBe(1860.02);
  });
});

describe("الرصيد: المدفوع على الفاتورة بينزل (محمود فؤاد L-CR-16720)", () => {
  it("الفاتورة النقدي أثرها صفر على الرصيد", () => {
    expect(paidOnInvoice({ invoice_type: "cash_sale", total: 6887, paid_amount: 0 })).toBe(6887);
    expect(invoiceEffect({ invoice_type: "cash_sale", total: 6887, paid_amount: 0 })).toEqual({ side: "customer", amount: 0 });
  });

  it("الكشف: ٧٧٥٫٠٢ + ١٬٥٨٥٫٠٠ − ١٬٨٦٠٫٠٢ = ٥٠٠٫٠٠", () => {
    const rows = statementRows(
      "p1",
      775.02,
      [
        inv({
          id: "L-CR-16720",
          party_id: "p1",
          invoice_type: "credit_sale",
          number: "L-CR-16720",
          total: 1585,
          paid_amount: 1860.02,
          payment_recorded: true,
          created_at: "2026-12-27T01:53:00.000Z",
          invoice_items: [],
        }),
      ],
      [],
      "customer",
      [],
    );
    const closing = rows[rows.length - 1]?.balance;
    expect(Math.round((closing ?? 0) * 100) / 100).toBe(500);
    // وفيه سطر مدفوع ظاهر على الكشف، مش مخفي في الرقم.
    expect(rows.some((r) => r.label.includes("مدفوع مع الفاتورة"))).toBe(true);
  });
});
