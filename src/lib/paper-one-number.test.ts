import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import { invoiceHtml, invoiceText } from "./share";
import type { AppSettings, Invoice, InvoiceItem, Payment } from "./types";

/**
 * نفس الرقم في كل ورقة: A4 · حرارية · PDF · رسالة واتساب.
 *
 * الأربعة بيقروا نفس `bal` من `paperAccountFor`، والاختبار ده بيثبّت الحكاية: لو ورقة اتبنت من
 * مصدر تاني، الرقم هيختلف وهنا هيفشل (مني، 14 ديسمبر 2026: الورق طبع 18,934.76 والقاعدة 1,000.02).
 */

const settings = {
  store_name: "شركة النور",
  phone: "01000000000",
  address: "شارع الجمهورية",
  currency: "ج.م",
  whatsapp_country_code: "20",
  language: "ar",
} as unknown as AppSettings;

const party = "c-mahmoud";
const item: InvoiceItem = { product_id: "x", product_name: "شاي", unit: "كرتونة", qty: 1, price: 780.02, total: 780.02, discount: 0, unit_factor: 1 } as unknown as InvoiceItem;
const invoice = {
  id: "inv-10685", number: "10685", invoice_type: "credit_sale", party_id: party, party_name: "محمود فؤاد",
  party_phone: null, subtotal: 780.02, discount: 0, total: 780.02, paid_amount: 0, notes: null, stock_applied: true,
  created_at: "2026-12-14T09:00:00Z", invoice_items: [item],
} as unknown as Invoice;
const older = [
  { ...invoice, id: "inv-1", number: "10400", total: 10000, subtotal: 10000, invoice_items: [], created_at: "2026-10-01T10:00:00Z" },
  { ...invoice, id: "inv-2", number: "10500", total: 8934.76, subtotal: 8934.76, invoice_items: [], created_at: "2026-10-20T10:00:00Z" },
] as unknown as Invoice[];
const vouchers: Payment[] = [];
for (let i = 0; i < 56; i++) vouchers.push({ id: `p-${i}`, party_id: party, party_type: "customer", direction: "in", amount: 300, created_at: "2026-11-10T10:00:00Z" } as unknown as Payment);
vouchers.push({ id: "p-56", party_id: party, party_type: "customer", direction: "in", amount: 1134.74, created_at: "2026-11-29T10:00:00Z" } as unknown as Payment);

const bal = invoiceBalance(invoice, 0, [...older, invoice], vouchers, "customer");
const num = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

describe("ورقة واحدة برقم واحد", () => {
  it("الرصيد السابق 1,000.02 في A4 والحرارية ورسالة واتساب", () => {
    expect(Math.round(bal.previous * 100) / 100).toBe(1000.02);
    const a4 = invoiceHtml(invoice, [item], settings, bal, "a4");
    const thermal = invoiceHtml(invoice, [item], settings, bal, "thermal80");
    const text = invoiceText(invoice, settings, bal);
    for (const [name, doc] of [["A4", a4], ["حرارية", thermal], ["واتساب", text]] as const) {
      expect(doc, name).toContain(num(bal.previous));
      expect(doc, name).toContain(num(bal.current));
      // والرقم الغلط (الفواتير لوحدها) ما يظهرش في أي ورقة
      expect(doc, name).not.toContain("18,934.76");
    }
  });
});
