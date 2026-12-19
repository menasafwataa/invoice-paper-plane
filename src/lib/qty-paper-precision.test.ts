import { describe, expect, it } from "vitest";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * ورقة وزن: ٠٫١٢٥ كجم × ١٠٠ ج/كجم (١٩ ديسمبر ٢٠٢٦). الورقة كانت تطبع «٠٫١٣ كجم» وسطر «١٢٫٥٠ ج»،
 * و٠٫١٣ × ١٠٠ = ١٣ — يعني الأرقام الظاهرة على الورقة مش بتضرب. الكمية بتتعرض بدقتها، والمبلغ
 * المخزّن ما بيتغيّرش.
 */
const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "i1", company_id: "co", user_id: "u", created_by: "u",
    created_at: "2026-12-19T09:00:00.000Z", branch_id: null, stock_applied: true,
    number: "CS-9", invoice_type: "cash_sale", party_type: "customer", party_id: null,
    party_name: null, party_phone: null, subtotal: 12.5, discount: 0, extra_charges: [],
    extra_total: 0, total: 12.5, paid_amount: 12.5, notes: null, ref_invoice_id: null,
    warehouse_id: null, ...over,
  }) as unknown as Invoice;

const line = (qty: number, price: number, total: number, unit = "كجم") =>
  ([{ id: "l1", company_id: "co", invoice_id: "i1", product_id: "p1", product_name: "شاي", qty, price, discount: 0, total, unit_cost: 60, unit_factor: 1, unit }] as unknown) as InvoiceItem[];

const settings = { currency: "ج.م", store_name: "شركة الاختبار", phone: null, address: null, invoice_footer: null } as never;

describe("دقة الكمية على الورق", () => {
  it("A4: ٠٫١٢٥ كجم بتظهر 0.125 مش 0.13، والإجمالي 12.5", () => {
    const html = invoiceHtml(inv({}), line(0.125, 100, 12.5), settings, undefined, "a4");
    expect(html).toContain("0.125");
    expect(html).not.toContain("0.13<");
    expect(html).not.toMatch(/>0\.13</);
    expect(html).toContain("12.5");
  });

  it("الحراري: نفس الدقة", () => {
    const html = invoiceHtml(inv({}), line(0.125, 100, 12.5), settings, undefined, "thermal80");
    expect(html).toContain("0.125");
    expect(html).not.toMatch(/>0\.13</);
  });

  it("١٫٢٥ × ٤٠ = 50 على الورقة", () => {
    const html = invoiceHtml(inv({ subtotal: 50, total: 50, paid_amount: 50 }), line(1.25, 40, 50), settings, undefined, "a4");
    expect(html).toContain("1.25");
    expect(html).toContain("50");
  });

  it("كمية صحيحة بتفضل من غير كسور: 3 مش 3.00", () => {
    const html = invoiceHtml(inv({ subtotal: 300, total: 300, paid_amount: 300 }), line(3, 100, 300, "قطعة"), settings, undefined, "a4");
    expect(html).toContain(">3<");
    expect(html).not.toContain("3.00");
  });
});
