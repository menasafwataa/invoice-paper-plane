import { describe, expect, it } from "vitest";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * ورقة المرتجع (١٩ ديسمبر ٢٠٢٦) — من PDF حقيقي في مراجعة ١:
 * رصيد سابق ١٥٠ · مرتجع ٩٥ · كاش رجع ٧٠ ← كشف الحساب بيقول ١٢٥.
 * الورقة كانت تطبع «الإجمالي ٢٤٥» (١٥٠ + ٩٥) وتحته «الباقي ١٢٥» — رقمين متناقضين على ورقة
 * بتتسلّم للعميل. والقاعدة: المرتجع بيأثر بالباقي (`−الإجمالي + الكاش`)، مش بإجماليه.
 *
 * والفوتر: «البضاعة المباعة لا تُرد ولا تُستبدل» على **إثبات رد** بتقول عكس المستند، والعميل
 * بيقراها وهو مستلم فلوسه.
 */
const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "r1", company_id: "co", user_id: "u", created_by: "u",
    created_at: "2026-12-19T09:00:00.000Z", branch_id: null, stock_applied: true,
    number: "RS-1", invoice_type: "sale_return", party_type: "customer", party_id: "cust-a",
    party_name: "عميل أ", party_phone: null, subtotal: 95, discount: 0, extra_charges: [],
    extra_total: 0, total: 95, paid_amount: 0, notes: null, ref_invoice_id: "a2",
    warehouse_id: null, ...over,
  }) as unknown as Invoice;

const items = [{ id: "i1", company_id: "co", invoice_id: "r1", product_id: "p1", product_name: "صنف 1", qty: 1, price: 95, discount: 0, total: 95, unit_cost: 60, unit_factor: 1 }] as unknown as InvoiceItem[];
const settings = { currency: "ج.م", store_name: "شركة الاختبار", phone: null, address: null, invoice_footer: null } as never;

/** قيمة سطر في بلوك الحساب (`<td class="k">label</td><td class="v">…`). */
function lineOf(html: string, label: string): string | null {
  // اللافتة على الورق بتيجي ومعاها اتجاه («الحساب السابق (عليكم)»)، فبنطابق بالبداية.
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

describe("ورقة المرتجع: مفيش رقمين بيتناقضوا", () => {
  it("سابق ١٥٠ · مرتجع ٩٥ · كاش رجع ٧٠: الإجمالي ١٢٥ زي «الباقي» بالحرف", () => {
    const html = invoiceHtml(
      inv({ refund_kind: "cash", refund_cash: 70 } as Partial<Invoice>),
      items,
      settings,
      { previous: 150, effect: -25, remaining: 0, current: 125 },
      "a4",
    );
    expect(lineOf(html, "الحساب السابق")).toBe("150");
    expect(lineOf(html, "إجمالي الفاتورة")).toBe("95");
    expect(lineOf(html, "ردّ كاش")).toBe("70");
    expect(lineOf(html, "الباقي")).toBe("125");
    // قاعدة مينا (٢٠ ديسمبر ٢٠٢٦): الخمس سطور. السابق ١٥٠ − نصيب المرتجع (٩٥ − ٧٠) = ١٢٥،
    // وهو نفسه «الباقي» — الرقمين متسقين مش متضادين.
    expect(lineOf(html, "الإجمالي")).toBe("55");
    expect(lineOf(html, "المدفوع")).toBe("0");
  });

  it("مرتجع إشعار دائن (من غير كاش): الإجمالي ٥٥ = ١٥٠ − ٩٥", () => {
    const html = invoiceHtml(
      inv({ refund_kind: "account" } as Partial<Invoice>),
      items,
      settings,
      { previous: 150, effect: -95, remaining: 0, current: 55 },
      "a4",
    );
    expect(lineOf(html, "الإجمالي")).toBe("55");
    expect(lineOf(html, "المدفوع")).toBe("0");
    expect(lineOf(html, "ردّ كاش")).toBeNull();
    expect(lineOf(html, "الباقي")).toBe("55");
  });

  it("فاتورة بيع عادية زي ما هي: الإجمالي = السابق + الفاتورة", () => {
    const html = invoiceHtml(
      inv({ invoice_type: "credit_sale", total: 5000, subtotal: 5000 } as Partial<Invoice>),
      items,
      settings,
      { previous: 10000, effect: 5000, remaining: 5000, current: 15000 },
      "a4",
    );
    expect(lineOf(html, "الإجمالي")).toBe("15,000".replace(",", ""));
  });
});

describe("فوتر المستند", () => {
  it("المرتجع ما بيقولش «البضاعة المباعة لا تُرد ولا تُستبدل»", () => {
    const html = invoiceHtml(
      inv({ refund_kind: "account" } as Partial<Invoice>),
      items,
      settings,
      { previous: 150, effect: -95, remaining: 0, current: 55 },
      "a4",
    );
    expect(html).not.toContain("البضاعة المباعة لا تُرد ولا تُستبدل");
    expect(html).toContain("إثبات رد بضاعة");
  });

  it("الفوتر المخصص بتاع الشركة ما بيتطبعش على المرتجع كمان", () => {
    const custom = { ...(settings as object), invoice_footer: "البضاعة المباعة لا تُرد ولا تُستبدل — شكرًا" } as never;
    const html = invoiceHtml(
      inv({ refund_kind: "account" } as Partial<Invoice>),
      items,
      custom,
      { previous: 150, effect: -95, remaining: 0, current: 55 },
      "a4",
    );
    expect(html).not.toContain("شكرًا");
    expect(html).toContain("إثبات رد بضاعة");
  });

  it("الفاتورة العادية بتحتفظ بالفوتر المخصص", () => {
    const custom = { ...(settings as object), invoice_footer: "شكرًا لتعاملكم معنا" } as never;
    const html = invoiceHtml(
      inv({ invoice_type: "credit_sale", total: 5000, subtotal: 5000 } as Partial<Invoice>),
      items,
      custom,
      { previous: 0, effect: 5000, remaining: 5000, current: 5000 },
      "a4",
    );
    expect(html).toContain("شكرًا لتعاملكم معنا");
  });
});
