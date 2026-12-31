import { describe, expect, it } from "vitest";
import { invoicePagesHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **فاتورة أطول من ورقة: ترقيم الصنف بيكمل** (٣١ ديسمبر ٢٠٢٦).
 *
 * ٨٠ مم بتاخد ٣٥ سطر في الورقة. الفاتورة اللي فوق كده بتتقسم، وكل ورقة كانت بتعيد الترقيم من ١ —
 * فوقتة ٤٠ سطر تطلع ورقتين: ١–٣٥ و١–٥، والعميل يقرا التانية كأنها فاتورة تانية (وفي داتا مينا
 * ٣ فواتير بـ٤٠ سطر). الرقم بيكمل: ٣٦–٤٠.
 */

const invoice = {
  id: "i1",
  number: "1001",
  invoice_type: "cash_sale",
  party_id: null,
  party_name: "عميل",
  subtotal: 400,
  discount: 0,
  total: 400,
  paid_amount: 400,
  created_at: "2026-12-30T10:00:00+00:00",
} as unknown as Invoice;

const items = Array.from({ length: 40 }, (_, i) => ({
  id: `it${i}`,
  invoice_id: "i1",
  product_id: `p${i}`,
  product_name: `صنف ${i + 1}`,
  qty: 1,
  price: 10,
  total: 10,
  discount: 0,
  unit: null,
  unit_factor: 1,
})) as unknown as InvoiceItem[];

describe("ترقيم البنود على ورق حراري مقسم", () => {
  const pages = invoicePagesHtml(invoice, items, null, undefined, "thermal80", undefined, 35);

  it("فاتورة ٤٠ صنف على ٨٠ مم = ورقتين", () => {
    expect(pages.length).toBe(2);
  });

  it("الورقة التانية بيكمّل من ٣٦ مش من ١", () => {
    expect(pages[0]!).toContain('class="ix">1<');
    expect(pages[0]!).toContain('class="ix">35<');
    expect(pages[1]!).toContain('class="ix">36<');
    expect(pages[1]!).toContain('class="ix">40<');
    expect(pages[1]!).not.toContain('class="ix">1<');
  });

  it("الورقة الأولى ما بتوصلش لرقم الورقة التانية", () => {
    expect(pages[0]!).not.toContain('class="ix">36<');
  });
});
