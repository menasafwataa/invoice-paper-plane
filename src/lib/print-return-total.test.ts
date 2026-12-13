import { describe, expect, it } from "vitest";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * ورقة المرتجع الكاش كانت بتطبع رقمين متضادين تحت بعض: «الاجمالي» = الرصيد السابق − إجمالي المرتجع،
 * و«الحساب الحالي» = الرصيد السابق زي ما هو (لأن الكاش اللي رجع بيلغي أثر المرتجع على المديونية).
 * على مرتجع ٢٠٠ ورصيد سابق ٥٠٠: الورقة كانت تقول «الاجمالي ٣٠٠» و«الحساب الحالي ٥٠٠».
 */
const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "r1",
    company_id: "co",
    user_id: "u",
    created_by: "u",
    created_at: "2026-12-12T09:00:00.000Z",
    branch_id: null,
    stock_applied: true,
    number: "R1",
    invoice_type: "sale_return",
    party_type: "customer",
    party_id: "cust-a",
    party_name: "عميل أ",
    party_phone: null,
    subtotal: 200,
    discount: 0,
    extra_charges: [],
    extra_total: 0,
    total: 200,
    paid_amount: 0,
    notes: null,
    ref_invoice_id: "a2",
    warehouse_id: null,
    ...over,
  }) as unknown as Invoice;

const items = [
  { id: "i1", company_id: "co", invoice_id: "r1", product_id: "p1", product_name: "صنف 1", qty: 2, price: 100, discount: 0, total: 200, unit_cost: 60, unit_factor: 1 },
] as unknown as InvoiceItem[];

const settings = { currency: "ج.م", store_name: "شركة الاختبار", phone: null, address: null, invoice_footer: null } as never;
const bal = { previous: 500, effect: 0, remaining: 0, current: 500 };

/** الرقم اللي على سطر معيّن في الورقة (بحث نصي مباشر، من غير regex على نص عربي). */
function lineOf(html: string, label: string): string | null {
  const needle = `<td class="k">${label}</td><td class="v">`;
  const at = html.indexOf(needle);
  if (at < 0) return null;
  const start = at + needle.length;
  const end = html.indexOf("<", start);
  return html.slice(start, end).replace(/[^\d.-]/g, "");
}

describe("ورقة المرتجع الكاش متسقة مع نفسها", () => {
  it("«الاجمالي» = الرصيد السابق + أثر المرتجع، مش الرصيد ناقص المرتجع", () => {
    const html = invoiceHtml(inv({ refund_kind: "cash", refund_cash: 200 } as Partial<Invoice>), items, settings, bal, "a4");
    expect(lineOf(html, "الاجمالي")).toBe("500");
    expect(lineOf(html, "الحساب السابق (عليكم)")).toBe("500");
    expect(lineOf(html, "الحساب الحالي (عليكم)")).toBe("500");
  });

  it("مرتجع بإشعار دائن: الأثر كامل، والاجمالي ٣٠٠", () => {
    const html = invoiceHtml(inv({ refund_kind: "account" } as Partial<Invoice>), items, settings, { previous: 500, effect: -200, remaining: 0, current: 300 }, "a4");
    expect(lineOf(html, "الاجمالي")).toBe("300");
  });

  it("مرتجع قديم من غير refund_cash: زي الإشعار الدائن بالحرف", () => {
    const html = invoiceHtml(inv({} as Partial<Invoice>), items, settings, { previous: 500, effect: -200, remaining: 0, current: 300 }, "a4");
    expect(lineOf(html, "الاجمالي")).toBe("300");
  });
});
