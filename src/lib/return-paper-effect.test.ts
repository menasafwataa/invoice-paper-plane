import { describe, expect, it } from "vitest";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * ورقة المرتجع الكاش كانت بتطبع رقمين متضادين تحت بعض (١٩ ديسمبر ٢٠٢٦).
 *
 * التطبيق بيحسب أثر المرتجع `−الإجمالي + الكاش اللي رجع` (`returnAccountEffect`)، وكشف الحساب
 * بيستخدم نفس الرقم. الورق كان بيجمع **الإجمالي كامل** في سطر «الإجمالي»، فمرتجع ٢٠٠ كاش على
 * رصيد ٥٠٠ كان يطبع «الإجمالي ٧٠٠» وتحته «الباقي ٥٠٠».
 */
const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "r1", company_id: "co", user_id: "u", created_by: "u",
    created_at: "2026-12-12T09:00:00.000Z", branch_id: null, stock_applied: true,
    number: "R1", invoice_type: "sale_return", party_type: "customer", party_id: "cust-a",
    party_name: "عميل أ", party_phone: null, subtotal: 200, discount: 0, extra_charges: [],
    extra_total: 0, total: 200, paid_amount: 0, notes: null, ref_invoice_id: "a2",
    warehouse_id: null, ...over,
  }) as unknown as Invoice;

const items = [{ id: "i1", company_id: "co", invoice_id: "r1", product_id: "p1", product_name: "صنف 1", qty: 2, price: 100, discount: 0, total: 200, unit_cost: 60, unit_factor: 1 }] as unknown as InvoiceItem[];
const settings = { currency: "ج.م", store_name: "شركة الاختبار", phone: null, address: null, invoice_footer: null } as never;

/** قيمة سطر في بلوك الحساب (`<td class="k">label</td><td class="v">…`). */
function lineOf(html: string, label: string): string | null {
  // اللافتة بتيجي ومعاها اتجاه: «الباقي (عليكم)»، فبنطابق بالبداية.
  const needle = `<td class="k">${label}`;
  const at = html.indexOf(needle);
  if (at < 0) return null;
  const vAt = html.indexOf(`<td class="v">`, at);
  if (vAt < 0) return null;
  const start = vAt + `<td class="v">`.length;
  const end = html.indexOf("</td>", start);
  const plain = html.slice(start, end).replace(/<[^>]*>/g, "");
  const num = plain.match(/-?\d[\d,]*(?:\.\d+)?/);
  return num ? num[0].replace(/,/g, "") : null;
}

describe("ورقة المرتجع الكاش", () => {
  it("مرتجع ٢٠٠ كاش على رصيد ٥٠٠: السابق ٥٠٠ · المرتجع ٢٠٠ · ردّ كاش ٢٠٠ · الباقي ٥٠٠", () => {
    const html = invoiceHtml(inv({ refund_kind: "cash", refund_cash: 200 } as Partial<Invoice>), items, settings, { previous: 500, effect: 0, remaining: 0, current: 500 }, "a4");
    expect(lineOf(html, "إجمالي الفاتورة")).toBe("200");
    expect(lineOf(html, "ردّ كاش")).toBe("200");
    expect(lineOf(html, "الباقي")).toBe("500");
    // قاعدة مينا (٢٠ ديسمبر ٢٠٢٦): الخمس سطور في كل مخرج. مرتجع رجّع كاشه كله: الإجمالي = السابق.
    expect(lineOf(html, "الإجمالي")).toBe("300");
  });

  it("مرتجع بإشعار دائن (من غير كاش): الباقي ٣٠٠ والأثر كامل", () => {
    const html = invoiceHtml(inv({ refund_kind: "account" } as Partial<Invoice>), items, settings, { previous: 500, effect: -200, remaining: 0, current: 300 }, "a4");
    expect(lineOf(html, "ردّ كاش")).toBeNull();
    expect(lineOf(html, "الباقي")).toBe("300");
    // إشعار دائن: الإجمالي = السابق − نصيب المرتجع = ٥٠٠ − ٢٠٠.
    expect(lineOf(html, "الإجمالي")).toBe("300");
  });

  it("فاتورة بيع عادية: الإجمالي = السابق + إجمالي الفاتورة زي ما كان", () => {
    const html = invoiceHtml(inv({ invoice_type: "credit_sale", party_type: "customer" } as Partial<Invoice>), items, settings, { previous: 500, effect: 200, remaining: 200, current: 700 }, "a4");
    expect(lineOf(html, "الإجمالي")).toBe("700");
  });
});
