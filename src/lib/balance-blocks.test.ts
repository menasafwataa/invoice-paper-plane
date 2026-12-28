import { describe, expect, it } from "vitest";
import { blocksForParty, partyBalanceOf } from "./balance-chain";
import type { Invoice, Payment } from "./types";

/**
 * **بلوك كل فاتورة من دوال الحساب نفسها** (٢٨ ديسمبر ٢٠٢٦، عيب PU-10624).
 *
 * الترحيل كان بيجمع الأثر بالإيد (`total − paid_amount`)، فمورد «وليد عادل» طلع الحساب السابق
 * ١٬٨٢٩٬٤٧٠٫٢٤ بدل ٤٬٢٧٨٬١٦٤٫٥٩. الاختبارات دي بتقفل الاتجاهات الأربعة:
 * عميل/مورد × فاتورة/سند، وكمان الفاتورة النقدية القديمة (paid_amount = 0 وهي مدفوعة) والسند
 * المربوط بالفاتورة.
 */

const at = (day: string) => `2026-12-${day}T10:00:00.000Z`;

const inv = (id: string, day: string, total: number, over: Partial<Invoice> = {}): Invoice =>
  ({
    id,
    number: id,
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "طرف",
    party_phone: null,
    subtotal: total,
    discount: 0,
    total,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: at(day),
    ...over,
  }) as unknown as Invoice;

const voucher = (id: string, day: string, amount: number, over: Partial<Payment> = {}): Payment =>
  ({
    id,
    party_id: "p1",
    party_type: "customer",
    amount,
    direction: "in",
    created_at: at(day),
    ...over,
  }) as unknown as Payment;

const blockOf = (blocks: Map<string, { previous: number; current: number }>, id: string) => {
  const b = blocks.get(id);
  if (!b) throw new Error(`no block for ${id}`);
  return b;
};

describe("عميل: فاتورة تزوّد وسند قبض ينزّل", () => {
  const invoices = [inv("1001", "01", 1000), inv("1002", "05", 500)];
  const payments = [voucher("v1", "03", 400)];

  it("الحساب السابق والإجمالي والرصيد بعد الفاتورة", () => {
    const blocks = blocksForParty({ invoices, payments, partyType: "customer", opening: 0 });
    expect(blockOf(blocks, "1001")).toMatchObject({ previous: 0, current: 1000 });
    // ١٠٠٠ − سند ٤٠٠ = ٦٠٠ قبل الفاتورة التانية، وبعدها ١١٠٠.
    expect(blockOf(blocks, "1002")).toMatchObject({ previous: 600, current: 1100 });
    expect(partyBalanceOf({ invoices, payments, partyType: "customer", opening: 0 })).toBe(1100);
  });

  it("فاتورة نقدية قديمة مخزّنة paid_amount = 0 وهي مدفوعة: ما بتزوّدش الدين", () => {
    const cash = inv("2001", "02", 700, { invoice_type: "cash_sale", paid_amount: 0 });
    const blocks = blocksForParty({ invoices: [cash, inv("1002", "05", 500)], payments: [], partyType: "customer", opening: 0 });
    expect(blockOf(blocks, "2001")).toMatchObject({ previous: 0, current: 0 });
    expect(blockOf(blocks, "1002")).toMatchObject({ previous: 0, current: 500 });
  });

  it("سند مربوط بالفاتورة بيتخصم من أثرها وما بيتحسبش مرتين", () => {
    const one = inv("3001", "01", 1000);
    const linked = voucher("v9", "01", 400, { invoice_id: "3001" });
    const blocks = blocksForParty({ invoices: [one], payments: [linked], partyType: "customer", opening: 0 });
    expect(blockOf(blocks, "3001")).toMatchObject({ previous: 0, current: 600 });
  });
});

describe("مورد: فاتورة شراء ترفع المستحق وسند صرف ينزّله", () => {
  const invoices = [
    inv("PU-1", "01", 5000, { invoice_type: "purchase", party_name: "وليد عادل" }),
    inv("PU-2", "06", 3000, { invoice_type: "purchase", party_name: "وليد عادل" }),
  ];
  const payments = [voucher("out-1", "04", 2000, { party_type: "supplier", direction: "out" })];

  it("الرصيد بيطلع ليه (موجب) بعد الشراء، وبيقلّ بالسند", () => {
    const blocks = blocksForParty({ invoices, payments, partyType: "supplier", opening: 0 });
    expect(blockOf(blocks, "PU-1")).toMatchObject({ previous: 0, current: 5000 });
    // ٥٠٠٠ − ٢٠٠٠ = ٣٠٠٠ قبل الفاتورة التانية، وبعدها ٦٠٠٠.
    expect(blockOf(blocks, "PU-2")).toMatchObject({ previous: 3000, current: 6000 });
    expect(partyBalanceOf({ invoices, payments, partyType: "supplier", opening: 0 })).toBe(6000);
  });

  it("شراء مدفوع جزئيًا: الأثر = المتبقي على الفاتورة", () => {
    const paid = inv("PU-3", "02", 5000, { invoice_type: "purchase", paid_amount: 2000 });
    const blocks = blocksForParty({ invoices: [paid], payments: [], partyType: "supplier", opening: 0 });
    expect(blockOf(blocks, "PU-3")).toMatchObject({ previous: 0, current: 3000 });
  });

  it("الافتتاحي بيدخل أول الرصيد", () => {
    const blocks = blocksForParty({ invoices: [invoices[0]!], payments: [], partyType: "supplier", opening: 1000 });
    expect(blockOf(blocks, "PU-1")).toMatchObject({ previous: 1000, current: 6000 });
  });
});

describe("مرتجع", () => {
  it("مرتجع بيع: الحساب السابق بينقص بقيمته، والكاش اللي رجع بيقلّل الأثر", () => {
    const sale = inv("1001", "01", 1000);
    const back = inv("R-1", "05", 95, { invoice_type: "sale_return", refund_cash: 70 });
    const blocks = blocksForParty({ invoices: [sale, back], payments: [], partyType: "customer", opening: 0 });
    expect(blockOf(blocks, "1001")).toMatchObject({ previous: 0, current: 1000 });
    expect(blockOf(blocks, "R-1")).toMatchObject({ previous: 1000, current: 975 });
  });
});

describe("تواريخ أرقام واتجاهات ناقصة (زي ملف مينا)", () => {
  it("سند تاريخه رقم epoch مش نص: بياخد مكانه الصح، مش أول القايمة", () => {
    const sale = inv("1001", "01", 1000);
    const later = inv("1002", "05", 500);
    const numeric = { ...voucher("v1", "01", 400), created_at: Date.parse("2026-12-03T10:00:00.000Z") } as unknown as Payment;
    const blocks = blocksForParty({ invoices: [sale, later], payments: [numeric], partyType: "customer", opening: 0 });
    expect(blockOf(blocks, "1002").previous).toBe(600);
  });

  it("سند direction = null: عميل يعني قبض ينزّل، مورد يعني صرف ينزّل", () => {
    const receipt = { ...voucher("v1", "03", 400), direction: null } as unknown as Payment;
    const customer = blocksForParty({
      invoices: [inv("1001", "01", 1000), inv("1002", "05", 500)],
      payments: [receipt],
      partyType: "customer",
      opening: 0,
    });
    expect(blockOf(customer, "1002").previous).toBe(600);

    const pay = {
      id: "o1",
      party_id: "p1",
      party_type: "supplier",
      amount: 2000,
      direction: null,
      created_at: "2026-12-03T10:00:00.000Z",
    } as unknown as Payment;
    const supplier = blocksForParty({
      invoices: [
        inv("PU-1", "01", 5000, { invoice_type: "purchase" }),
        inv("PU-2", "05", 1000, { invoice_type: "purchase" }),
      ],
      payments: [pay],
      partyType: "supplier",
      opening: 0,
    });
    expect(blockOf(supplier, "PU-2").previous).toBe(3000);
  });
});
