import { describe, expect, it } from "vitest";
import { exportPaid } from "./invoice-export";
import type { Invoice } from "./types";

const inv = (o: Partial<Invoice>): Invoice => ({ invoice_type: "credit_sale", total: 0, ...o }) as Invoice;

/**
 * **التصدير ما يقولش «مدفوع ٠» وجنبه «متبقي ٥٬٧٨١٫٥٠»** (٣٠ ديسمبر ٢٠٢٦).
 *
 * العمود المخزّن `paid_amount` بيتجاهل السند المربوط وقاعدة النقدي القديم، والمتبقي محسوب حيّ —
 * فالشيت كان بيطلع برقمين مش متوافقين. القاعدة: العمودين من نفس اللحظة.
 */
describe("«المدفوع» في تصدير الفواتير", () => {
  it("L-PU-16711: فاتورة شراء ٥٬٩٤٠ مدفوعها على الفاتورة صفر وعليها سند ١٥٨٫٥٠", () => {
    const invoice = inv({ invoice_type: "purchase", total: 5940, paid_amount: 0, payment_recorded: true });
    // المتبقي اللي القايمة بتحسبه = ٥٩٤٠ − ١٥٨٫٥٠
    expect(exportPaid(invoice, 5781.5)).toBe(158.5);
  });

  it("الإجمالي = المدفوع + المتبقي بالقرش", () => {
    const invoice = inv({ total: 5940 });
    const remaining = 5781.5;
    expect(exportPaid(invoice, remaining) + remaining).toBe(5940);
  });

  it("بيع نقدي قديم (paid_amount صفر ومدفوع بالكامل): المدفوع = الإجمالي", () => {
    const invoice = inv({ invoice_type: "cash_sale", total: 500, paid_amount: 0 });
    expect(exportPaid(invoice, 0)).toBe(500);
  });

  it("فاتورة اتقفلت بالكامل: المدفوع = الإجمالي والمتبقي صفر", () => {
    const invoice = inv({ total: 1000, paid_amount: 1000, payment_recorded: true });
    expect(exportPaid(invoice, 0)).toBe(1000);
  });

  it("المرتجع مالهوش مدفوع", () => {
    const invoice = inv({ invoice_type: "sale_return", total: 200 });
    expect(exportPaid(invoice, 0)).toBe(0);
  });

  it("مفيش رقم سالب لو المتبقي أكبر من الإجمالي (بيانات قديمة)", () => {
    expect(exportPaid(inv({ total: 100 }), 150)).toBe(0);
  });
});
