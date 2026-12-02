import { describe, expect, it } from "vitest";
import { invoiceHtml, invoiceText, quotationHtml } from "./share";
import type { AppSettings, Invoice, Quotation } from "./types";

const settings = {
  user_id: "u1",
  store_name: "شركة النور",
  phone: "01000000000",
  address: "شارع الجمهورية",
  currency: "ج.م",
  whatsapp_country_code: "20",
  pricing_mode: "global",
  app_pin_hash: null,
  invoice_footer: null,
  logo_path: "company/logo.png",
  rep_name: null,
  rep_phone: null,
  language: "ar",
  currency_code: null,
  lock_timeout_minutes: -1,
  pin_for_delete: false,
} as AppSettings;

const invoice = {
  id: "i1",
  number: "12",
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "",
  party_phone: null,
  subtotal: 50,
  discount: 0,
  total: 50,
  paid_amount: 50,
  notes: null,
  stock_applied: true,
  created_at: "2026-12-02T08:00:00Z",
  invoice_items: [{ product_id: "x", product_name: "صنف", unit: "قطعة", qty: 1, price: 50, total: 50, discount: 0, unit_factor: 1 }],
} as unknown as Invoice;

const quotation = {
  id: "q1",
  number: "3",
  party_name: "عميل",
  party_phone: null,
  discount: 0,
  total: 50,
  notes: null,
  created_at: "2026-12-02T08:00:00Z",
  items: [{ product_id: "x", product_name: "صنف", unit: "قطعة", qty: 1, price: 50, total: 50, discount: 0, unit_factor: 1 }],
} as unknown as Quotation;

describe("thermal branding", () => {
  it("thermal invoice carries logo, company name and details at the top", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "thermal80");
    expect(html).toContain("<img");
    expect(html).toContain("company/logo.png");
    expect(html).toContain("شركة النور");
    expect(html).toContain("01000000000");
    expect(html).toContain("شارع الجمهورية");
  });
  it("thermal quotation carries the same branding", () => {
    const html = quotationHtml(quotation, settings, "thermal58");
    expect(html).toContain("company/logo.png");
    expect(html).toContain("شركة النور");
    expect(html).toContain("01000000000");
  });
  it("A4 invoice keeps its branding", () => {
    const html = invoiceHtml(invoice, invoice.invoice_items ?? [], settings, undefined, "a4");
    expect(html).toContain("company/logo.png");
    expect(html).toContain("شركة النور");
  });
  it("plain-text receipt (Bluetooth) starts with company name and details", () => {
    const text = invoiceText(invoice, settings);
    expect(text.startsWith("شركة النور\n01000000000 — شارع الجمهورية\n")).toBe(true);
  });
});
