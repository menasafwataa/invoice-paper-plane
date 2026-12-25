import { describe, expect, it } from "vitest";
import { invoiceBalance, partyBalance, statementRows, paidOnInvoice } from "./accounting";
import type { Invoice, Party } from "./types";

/**
 * **بيع نقدي قديم بـ`paid_amount = 0`**: الحساب والكشف بيعدّوه مدفوع بالكامل (`paidOnInvoice`)،
 * وبلوك حساب الفاتورة كان بياخد الصفر الخام فيحسب على العميل إجمالي الفاتورة كله. النتيجة رقمين
 * لنفس الحساب في نفس اللحظة، والورق (اللي بيتسلّم للعميل) بيطبع الغلط (٢٥ ديسمبر ٢٠٢٦).
 */
const party: Party = {
  id: "c1",
  name: "عميل",
  opening_balance: 0,
  party_type: "customer",
} as unknown as Party;

const cashSale = {
  id: "i1",
  number: 1,
  invoice_type: "cash_sale",
  party_id: "c1",
  party_name: "عميل",
  created_at: "2026-12-20T12:00:00.000Z",
  subtotal: 300,
  discount: 0,
  extra_total: 0,
  extra_charges: [],
  total: 300,
  paid_amount: 0,
  invoice_items: [],
} as unknown as Invoice;

describe("بلوك حساب الفاتورة على بيع نقدي قديم (paid_amount = 0)", () => {
  it("الفاتورة النقدية القديمة مدفوعة بالكامل في الحساب", () => {
    expect(paidOnInvoice(cashSale)).toBe(300);
    expect(partyBalance("c1", 0, [cashSale], [], "customer")).toBe(0);
  });

  it("الحساب السابق والرصيد بعد الفاتورة = صفر، مش إجمالي الفاتورة", () => {
    const bal = invoiceBalance(cashSale, 0, [cashSale], [], "customer");
    expect(bal.previous).toBe(0);
    expect(bal.effect).toBe(0);
    expect(bal.remaining).toBe(0);
    expect(bal.current).toBe(0);
  });

  it("بلوك الفاتورة يطابق ختام الكشف لنفس العميل", () => {
    const bal = invoiceBalance(cashSale, 0, [cashSale], [], "customer");
    const rows = statementRows("c1", 0, [cashSale], [], "customer");
    const closing = rows.length ? rows[rows.length - 1]!.balance : 0;
    expect(bal.current).toBe(closing);
  });

  it("نقدي قديم مع فاتورة آجلة بعدها: السابق = 0 والرصيد = الآجل بس", () => {
    const credit = { ...cashSale, id: "i2", number: 2, invoice_type: "credit_sale", total: 100, paid_amount: 0, created_at: "2026-12-21T12:00:00.000Z" } as unknown as Invoice;
    const bal = invoiceBalance(credit, 0, [cashSale, credit], [], "customer");
    expect(bal.previous).toBe(0);
    expect(bal.current).toBe(100);
  });
});

/**
 * **خانات أعمار الديون** على نفس الحساب: عميل رصيده صفر أو دائن ما ينفعش يطلع عليه «٢٤٠ في ٣٠ يوم»،
 * وده الرقم اللي بيتطالب بيه في المكالمة ورسالة الواتساب (٢٥ ديسمبر ٢٠٢٦).
 */
describe("أعمار الديون على بيع نقدي قديم", () => {
  it("الخانات بتجمع على نفس رصيد الطرف", async () => {
    const { agingBuckets } = await import("./accounting");
    const ret = {
      ...cashSale,
      id: "r1",
      number: 2,
      invoice_type: "sale_return",
      total: 100,
      paid_amount: 0,
      refund_cash: 40,
      created_at: "2026-12-21T12:00:00.000Z",
    } as unknown as Invoice;
    const invoices = [cashSale, ret];
    const balance = partyBalance("c1", 0, invoices, [], "customer");
    const aging = agingBuckets("c1", 0, invoices, [], "customer", new Date("2026-12-25T00:00:00.000Z"));
    expect(balance).toBe(-60);
    expect(aging.owed).toBe(0);
    expect(aging.d0_30 + aging.d31_60 + aging.d61_90 + aging.over90).toBe(aging.owed);
  });

  it("نسخة الجهاز ونسخة السيرفر لنفس المستند ما بيتحسبوش مرتين", async () => {
    const { agingBuckets } = await import("./accounting");
    const credit = { ...cashSale, id: "s1", number: 5, invoice_type: "credit_sale", total: 200, paid_amount: 0 } as unknown as Invoice;
    const serverCopy = { ...credit, id: "srv-5" } as unknown as Invoice;
    const aging = agingBuckets("c1", 0, [credit, serverCopy], [], "customer", new Date("2026-12-25T00:00:00.000Z"));
    expect(aging.owed).toBe(200);
  });
});
