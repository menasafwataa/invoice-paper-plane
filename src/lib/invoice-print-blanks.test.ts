import { describe, expect, it } from "vitest";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * ورق الفاتورة: الطباعة من سطور الفاتورة نفسها، والخانة المش موجودة تتطبع «—».
 *
 * مين (١٧ ديسمبر ٢٠٢٦): «الفاتورة المطبوعة تتطبع من بياناتها المحفوظة على سطورها هي، مش من جدول
 * الأصناف» و«أي خانة مش موجودة على الورق تتطبع — مش فاضية ومش صفر».
 */
const invoice = {
  id: "inv1",
  number: 10686,
  invoice_type: "cash_sale",
  party_name: "عميل",
  created_at: "2026-12-14T12:00:00.000Z",
  subtotal: 0,
  discount: 0,
  extra_total: 0,
  total: 0,
  paid_amount: 0,
  stock_applied: true,
} as unknown as Invoice;

const line = (patch: Partial<InvoiceItem>): InvoiceItem =>
  ({ id: "l1", product_id: "p1", product_name: "استربس اطياب", unit: "قطعة", qty: 2, price: 100, total: 200, unit_factor: 1, discount: 0, ...patch }) as InvoiceItem;

describe("طباعة الفاتورة", () => {
  it("بتقرا الاسم والسعر والوحدة من سطر الفاتورة نفسه (مش من جدول الأصناف)", () => {
    const html = invoiceHtml(invoice, [line({})], null, undefined, "a4");
    expect(html).toContain("استربس اطياب");
    expect(html).toContain("قطعة");
    expect(html).toContain("100");
  });

  it("اسم الصنف الفاضي بيتطبع «—»", () => {
    const html = invoiceHtml(invoice, [line({ product_name: "" })], null, undefined, "a4");
    expect(html).toContain("—");
  });

  it("سعر مش موجود بيتطبع «—» مش صفر", () => {
    const html = invoiceHtml(invoice, [line({ price: null as unknown as number, total: null as unknown as number })], null, undefined, "a4");
    expect(html).toContain("—");
  });

  it("صفر حقيقي (بند هدية) بيتطبع صفر مش «—»", () => {
    const html = invoiceHtml(invoice, [line({ price: 0, total: 0, promo_kind: "bonus", promo_name: "هدية" })], null, undefined, "a4");
    expect(html).toContain("هدية");
    expect(html).not.toContain("—</td><td>—");
  });
});

describe("الورق النقدي: عميل من غير حساب", () => {
  const cash = { ...invoice, party_id: null, party_name: "عميل نقدي 90003", subtotal: 200, total: 200, paid_amount: 50 } as unknown as Invoice;

  it("ما بيطبعش «الحساب السابق» ولا «الإجمالي» ولا «غير متاح»", () => {
    const html = invoiceHtml(cash, [line({})], null, undefined, "a4");
    expect(html).not.toContain("الحساب السابق");
    // الفاتورة النقدية بلا طرف مالهاش حساب، فمالهاش سطر «الإجمالي» (السابق + الفاتورة) — بس
    // «الباقي» بتطبعها لأنه باقي الفاتورة نفسها.
    expect(html).not.toContain('class="k">الإجمالي');
    expect(html).not.toContain("الرصيد غير متاح");
  });

  it("بيطبع «الباقي» بعد «المدفوع» بالرقم الصح", () => {
    const html = invoiceHtml(cash, [line({})], null, undefined, "a4");
    expect(html).toContain("الباقي");
    expect(html).toContain("150");
    // الترتيب: إجمالي الفاتورة ← المدفوع ← الباقي
    const order = ["إجمالي الفاتورة", "المدفوع", "الباقي"].map((s) => html.indexOf(s));
    expect(order[0]).toBeLessThan(order[1]!);
    expect(order[1]).toBeLessThan(order[2]!);
  });

  it("الفاتورة اللي ليها حساب طرف بتفضل بسطرين الحساب زي ما هما", () => {
    const withParty = { ...cash, party_id: "c1" } as Invoice;
    const html = invoiceHtml(withParty, [line({})], null, undefined, "a4");
    expect(html).toContain("الحساب السابق");
    expect(html).toContain("الباقي");
  });
});
