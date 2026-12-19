import { describe, expect, it } from "vitest";
import { quotationHtml } from "./share";
import type { AppSettings, Quotation } from "./types";

/**
 * **الكمية في عرض السعر عدد، مش فلوس** (عيب ٨٩، ١٩ ديسمبر ٢٠٢٦).
 *
 * `quotationHtml` كانت بتطبع خانة الكمية بـ`money(it.qty)`، فالورق يقول «2 ج.م كرتونة» —
 * كمية بفلوس. الفاتورة بتطبع نفس الخانة عدد (`qtyCell`)، وعرض السعر لازم يتقري زيها.
 */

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
  logo_path: null,
  rep_name: null,
  rep_phone: null,
  language: "ar",
  currency_code: null,
  lock_timeout_minutes: -1,
  pin_for_delete: false,
} as AppSettings;

const quotation = {
  id: "q1",
  number: "3",
  party_name: "عميل",
  party_phone: null,
  discount: 0,
  total: 200,
  notes: null,
  created_at: "2026-12-02T08:00:00Z",
  extra_charges: [],
  items: [
    { product_id: "x", product_name: "زيت", unit: "كرتونة", qty: 2, price: 100, total: 200, discount: 0, unit_factor: 1 },
    { product_id: "y", product_name: "سكر", unit: "كيس", qty: 1.5, price: 20, total: 30, discount: 0, unit_factor: 1 },
  ],
} as unknown as Quotation;

describe("عرض السعر: الكمية عدد مش فلوس", () => {
  it("A4: خانة الكمية عدد والوحدة جنبها، والسعر والإجمالي هما اللي بفلوس", () => {
    const html = quotationHtml(quotation, settings, "a4");
    // الكمية 2 والوحدة كرتونة، من غير عملة
    expect(html).toContain("<td>2 كرتونة</td>");
    expect(html).toContain("<td>1.5 كيس</td>");
    // ولا خانة كمية فيها عملة
    expect(html).not.toContain("2 ج.م كرتونة");
    expect(html).not.toContain(">2 ج.م<");
    // السعر والإجمالي زي ما هما، بالعملة
    expect(html).toContain("100 ج.م");
    expect(html).toContain("200 ج.م");
  });

  it("حراري: نفس القاعدة — الكمية عدد في خانتها", () => {
    const html = quotationHtml(quotation, settings, "thermal58");
    // الصف كامل: الكمية عدد، والسعر والإجمالي بفلوس
    expect(html).toContain("<td>2</td><td>100 ج.م</td><td>200 ج.م</td>");
    expect(html).not.toContain(">2 ج.م<");
    expect(html).not.toContain("ج.م كرتونة");
  });
});
