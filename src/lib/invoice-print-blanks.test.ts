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
