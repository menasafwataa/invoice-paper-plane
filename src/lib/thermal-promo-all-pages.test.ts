import { describe, expect, it } from "vitest";
import { INVOICE_PAGE_ITEMS, invoicePagesHtml } from "./share";
import type { AppSettings, Invoice, InvoiceItem } from "./types";

/**
 * **«وفّرت من عروض الكميات» على ورقة حرارية من كذا صفحة = توفير الفاتورة كلها** (٢٩ ديسمبر ٢٠٢٦).
 *
 * بلوك الحساب بيتطبع على الورقة الأخيرة بس، وكان بيحسب `promoSaved(items)` من **صفوف الورقة دي**
 * (`items` = آخر ٣٥ سطر). فاتورة ٤٠ سطر والعرض على أول سطر كانت تطبع «وفّرت ٠» أو رقم ناقص — والعميل
 * يقرا إن مفيش توفير وهو واخد عرض. الرقم بقى جاي من الفاتورة كلها زي مجموع الكميات والإجمالي.
 */
const settings = {
  store_name: "شركة النور",
  phone: "01000000000",
  address: "شارع الجمهورية",
  currency: "ج.م",
  whatsapp_country_code: "20",
  language: "ar",
} as unknown as AppSettings;

const line = (i: number, promo = 0): InvoiceItem =>
  ({
    product_id: `p-${i}`,
    product_name: `صنف ${i}`,
    unit: "قطعة",
    qty: 1,
    price: 100,
    total: 100,
    discount: 0,
    promo_discount: promo,
    unit_factor: 1,
  }) as unknown as InvoiceItem;

// سطرين زيادة عن ورقة واحدة، والعرض كله على **أول** سطر (مش على الورقة الأخيرة).
const items = Array.from({ length: INVOICE_PAGE_ITEMS + 2 }, (_, i) => line(i, i === 0 ? 30 : 0));
const total = items.reduce((s, it) => s + (Number(it.total) || 0), 0);
const invoice = {
  id: "inv-multi",
  number: "7001",
  invoice_type: "credit_sale",
  party_id: null,
  party_name: "",
  party_phone: null,
  subtotal: total,
  discount: 0,
  total,
  paid_amount: total,
  notes: null,
  stock_applied: true,
  created_at: "2026-12-29T09:00:00Z",
  invoice_items: items,
} as unknown as Invoice;

describe("فاتورة حرارية من كذا صفحة", () => {
  const pages = invoicePagesHtml(invoice, items, settings, undefined, "thermal80");

  it("بتتقسّم على ورقتين", () => {
    expect(pages.length).toBe(2);
  });

  it("الورقة الأخيرة بس فيها بلوك الحساب", () => {
    expect(pages[0]).not.toContain("وفّرت من عروض الكميات");
    expect(pages[1]).toContain("وفّرت من عروض الكميات");
  });

  it("التوفير المطبوع = توفير الفاتورة كلها (٣٠) مش توفير الورقة الأخيرة (٠)", () => {
    expect(pages[1]).toMatch(/وفّرت من عروض الكميات[\s\S]{0,120}30/);
  });

  it("ورقة واحدة ما اتغيّرتش: نفس الرقم من الصفوف", () => {
    const one = invoicePagesHtml(invoice, items.slice(0, 3), settings, undefined, "thermal80");
    expect(one.length).toBe(1);
    expect(one[0]).toMatch(/وفّرت من عروض الكميات[\s\S]{0,120}30/);
  });
});
