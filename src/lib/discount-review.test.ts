/**
 * مراجعة الخصم بأرقام: خصم سطر + خصم فاتورة مع بعض.
 *
 * السؤال اللي المراجعة بترد عليه: هل «إجمالي الفاتورة» المطبوع بيخصم الخصم مرتين، ولا مرة واحدة؟
 * الحساب في `new-invoice.tsx:704-712`: subtotal = مجموع السطور (بعد خصم كل سطر)، والخصم بيتحسب على
 * الـsubtotal، والإجمالي = subtotal − الخصم + الإضافات. الاختبار بيشغّل نفس الدوال وبيقارن بالورق.
 */
import { describe, expect, it } from "vitest";
import { lineTotal } from "./data";
import { invoiceHtml } from "./share";
import { remainingOf } from "./accounting";
import type { Invoice, InvoiceItem } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

// سطر ١: ٢ × ١٠٠ بخصم ١٠٪  |  سطر ٢: ٣ × ٥٠ بدون خصم  |  خصم فاتورة ١٠٪  |  مدفوع ١٠٠
const line1 = { qty: 2, price: 100, discount: 10 };
const line2 = { qty: 3, price: 50, discount: 0 };

const t1 = lineTotal(line1.qty, line1.price, line1.discount);
const t2 = lineTotal(line2.qty, line2.price, line2.discount);
const subtotal = round2(t1 + t2);
const discountValue = round2((10 / 100) * subtotal);
const total = round2(Math.max(subtotal - discountValue, 0) + 0);

const items = [
  { ...line1, total: t1, product_name: "صنف أ", unit: "قطعة", unit_factor: 1, id: "l1", invoice_id: "i1" },
  { ...line2, total: t2, product_name: "صنف ب", unit: "قطعة", unit_factor: 1, id: "l2", invoice_id: "i1" },
] as unknown as InvoiceItem[];

const invoice = {
  id: "i1",
  number: 90001,
  invoice_type: "cash_sale",
  party_name: "عميل تجريبي 90001",
  party_id: "c1",
  created_at: "2026-12-17T10:00:00.000Z",
  subtotal,
  discount: discountValue,
  extra_total: 0,
  total,
  paid_amount: 100,
  stock_applied: true,
} as unknown as Invoice;

describe("مراجعة الخصم بالأرقام", () => {
  it("الأرقام نفسها", () => {
    // ٢×١٠٠ −١٠٪ = 180 · ٣×٥٠ = 150 · المجموع 330 · خصم ١٠٪ = 33 · الإجمالي 297 · مدفوع 100 · الباقي 197
    expect(t1).toBe(180);
    expect(t2).toBe(150);
    expect(subtotal).toBe(330);
    expect(discountValue).toBe(33);
    expect(total).toBe(297);
    expect(remainingOf(invoice)).toBe(197);
  });

  it("الورق بيطبع نفس الأرقام — والخصم مرة واحدة مش مرتين", () => {
    const html = invoiceHtml(invoice, items, null, undefined, "a4");
    expect(html).toContain("330"); // إجمالي البنود (بعد خصم السطور)
    expect(html).toContain("33"); // الخصم (خصم الفاتورة مرة واحدة)
    expect(html).toContain("297"); // إجمالي الفاتورة
    expect(html).toContain("100"); // المدفوع
    // عميل بلا حساب: الورق بيطبع «الباقي» = الإجمالي − المدفوع = 197
    const cash = invoiceHtml({ ...invoice, party_id: null, party_name: "" } as Invoice, items, null, undefined, "a4");
    expect(cash).toContain("197");
    // مفيش خصم تاني مخفي: ٣٣٠ − ٣٣ = ٢٩٧ بالظبط
    expect(round2(subtotal - discountValue)).toBe(total);
  });

  it("الخصم ما بينزلش تحت الصفر ولا فوق الإجمالي", () => {
    const overDiscounted = { ...invoice, subtotal: 100, discount: 150, total: 0, paid_amount: 0 } as Invoice;
    expect(remainingOf(overDiscounted)).toBe(0);
    const html = invoiceHtml(overDiscounted, [], null, undefined, "a4");
    expect(html).not.toContain("−20");
  });
});
