import { describe, expect, it } from "vitest";
import { invoicePaidLine } from "./invoice-paid-line";
import { remainingOf } from "./accounting";

/**
 * كارت «البنود مش على الموبايل»: «المدفوع» و«الباقي» لازم يخرجوا من نفس القاعدة، وإلا بيع نقدي
 * قديم يقرا «مدفوع ٠ · باقي ٠».
 */
describe("سطر المدفوع على كارت الفاتورة", () => {
  it("بيع نقدي قديم بـ paid_amount صفر = مدفوع بالكامل (زي الرصيد)", () => {
    expect(invoicePaidLine({ invoice_type: "cash_sale", total: 500, paid_amount: 0 })).toBe(500);
  });

  it("نقدي جديد مسجّل إنه مادفعش: صفر بالحرف", () => {
    expect(invoicePaidLine({ invoice_type: "cash_sale", total: 500, paid_amount: 0, payment_recorded: true })).toBe(0);
  });

  it("آجل مدفوع جزئي: المبلغ المسجّل", () => {
    expect(invoicePaidLine({ invoice_type: "credit_sale", total: 1000, paid_amount: 200 })).toBe(200);
  });

  it("فاتورة شراء: المبلغ المسجّل", () => {
    expect(invoicePaidLine({ invoice_type: "purchase", total: 900, paid_amount: 300 })).toBe(300);
  });

  it("المرتجع مالهوش مدفوع", () => {
    expect(invoicePaidLine({ invoice_type: "sale_return", total: 200, paid_amount: 200 })).toBe(0);
    expect(invoicePaidLine({ invoice_type: "purchase_return", total: 200, paid_amount: 0 })).toBe(0);
  });
});

/**
 * **السطرين على الكارت بيكملوا بعض** (٣٠ ديسمبر ٢٠٢٦، طلب الوالد): «المدفوع» و«الباقي» تحت بعض
 * على نفس الكارت، فلازم مجموعهم = الإجمالي. الحالتين اللي طلب يقيسهم بالحرف.
 */
describe("كارت «البنود مش على الموبايل»: مدفوع + باقي = الإجمالي", () => {
  const card = (inv: { invoice_type: string; total: number; paid_amount: number; payment_recorded?: boolean }) => {
    const paid = invoicePaidLine(inv);
    // نفس اللي الكارت بيحسبه: `invoiceRemaining` = `remainingOf` ناقص السندات المربوطة (صفر على
    // فاتورة مش متحمّلة)، والمرتجع صفر. بنستخدم `remainingOf` من الحساب بدل استيراد الراوت.
    const remaining = inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return"
      ? 0
      : Math.max(Math.round(remainingOf(inv as never) * 100) / 100, 0);
    return { paid, remaining, sum: Math.round((paid + remaining) * 100) / 100 };
  };

  it("نقدي قديم مش متحمّل على الجهاز (paid_amount = 0): مدفوع = الإجمالي · باقي ٠", () => {
    const r = card({ invoice_type: "cash_sale", total: 500, paid_amount: 0 });
    expect(r).toEqual({ paid: 500, remaining: 0, sum: 500 });
  });

  it("آجل ٢٠٠ مش مدفوع: مدفوع ٠ · باقي ٢٠٠", () => {
    const r = card({ invoice_type: "credit_sale", total: 200, paid_amount: 0 });
    expect(r).toEqual({ paid: 0, remaining: 200, sum: 200 });
  });

  it("آجل مدفوع جزئي: ١٠٠٠ عليهم ٢٠٠ ⇒ مدفوع ٢٠٠ · باقي ٨٠٠", () => {
    const r = card({ invoice_type: "credit_sale", total: 1000, paid_amount: 200 });
    expect(r).toEqual({ paid: 200, remaining: 800, sum: 1000 });
  });

  it("مرتجع: مفيش مدفوع ومفيش باقي", () => {
    const r = card({ invoice_type: "sale_return", total: 300, paid_amount: 300 });
    expect(r).toEqual({ paid: 0, remaining: 0, sum: 0 });
  });
});
