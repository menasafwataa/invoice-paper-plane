import { describe, expect, it } from "vitest";
import { invoiceHtml } from "./share";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **أسماء السطور اتغيّرت، والأرقام هي هي** (٣٠ ديسمبر ٢٠٢٦): الورق بقى يقول «الحساب السابق (لنا)»
 * و«الباقي من الفاتورة» بدل «(عليكم)» و«الباقي (عليكم)» — نفس الأرقام (٣٠٠ · ٠ · ٥٠٠)، والكلام
 * بقى مطابق لكشف الحساب. الحارس بيثبت الأرقام والتسلسل، مش الحرف القديم.
 *
 * ورقة المرتجع الكاش كانت بتطبع رقمين متضادين تحت بعض: «الإجمالي» = الرصيد السابق − إجمالي المرتجع،
 * و«الحساب الحالي» = الرصيد السابق زي ما هو (لأن الكاش اللي رجع بيلغي أثر المرتجع على المديونية).
 * على مرتجع ٢٠٠ ورصيد سابق ٥٠٠: الورقة كانت تقول «الإجمالي ٣٠٠» و«الحساب الحالي ٥٠٠».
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
/**
 * قيمة سطر في بلوك الحساب. مثبّتة على `<td class="k">` بتاع البلوك نفسه: بعد ما رأس العمود
 * بقى «الإجمالي» زي سطر الحساب، أول «الإجمالي» في الـHTML بقى رأس العمود مش السطر.
 */
function lineOf(html: string, label: string): string | null {
  const needle = `<td class="k">${label}</td><td class="v">`;
  const at = html.indexOf(needle);
  if (at < 0) return null;
  const start = at + needle.length;
  const end = html.indexOf("</td>", start);
  // رقم المبلغ بس: «ج.م» فيها نقطة، فلو شيلنا كل حاجة مش رقم كانت النقطة هتفضل في الآخر.
  const plain = html.slice(start, end).replace(/<[^>]*>/g, "");
  const num = plain.match(/-?\d[\d,]*(?:\.\d+)?/);
  return num ? num[0].replace(/,/g, "") : null;
}

describe("ورقة المرتجع الكاش متسقة مع نفسها", () => {
  it("المرتجع بيطبع الخمس سطور — الإجمالي = السابق − نصيب المرتجع", () => {
    const html = invoiceHtml(inv({ refund_kind: "cash", refund_cash: 200 } as Partial<Invoice>), items, settings, bal, "a4");
    // قاعدة مينا (٢٠ ديسمبر ٢٠٢٦): الخمس سطور في كل مخرج. مرتجع ٢٠٠ رجّع كاشه كله على سابق ٥٠٠
    // ⇒ الإجمالي = السابق (٥٠٠)، و«ردّ كاش» سطر إضافي تحته.
    expect(lineOf(html, "الإجمالي")).toBe("300");
    expect(lineOf(html, "المدفوع")).toBe("0");
    expect(lineOf(html, "الحساب السابق (لنا)")).toBe("500");
    expect(lineOf(html, "ردّ كاش")).toBe("200");
    expect(lineOf(html, "الباقي من الفاتورة")).toBe("500");
  });

  it("مرتجع بإشعار دائن: مفيش سطر كاش، والباقي ٣٠٠", () => {
    const html = invoiceHtml(inv({ refund_kind: "account" } as Partial<Invoice>), items, settings, { previous: 500, effect: -200, remaining: 0, current: 300 }, "a4");
    expect(lineOf(html, "الإجمالي")).toBe("300");
    expect(lineOf(html, "المدفوع")).toBe("0");
    expect(lineOf(html, "ردّ كاش")).toBeNull();
    expect(lineOf(html, "الباقي من الفاتورة")).toBe("300");
  });

  it("مرتجع قديم من غير refund_cash: زي الإشعار الدائن بالحرف", () => {
    const html = invoiceHtml(inv({} as Partial<Invoice>), items, settings, { previous: 500, effect: -200, remaining: 0, current: 300 }, "a4");
    expect(lineOf(html, "الإجمالي")).toBe("300");
    expect(lineOf(html, "ردّ كاش")).toBeNull();
    expect(lineOf(html, "الباقي من الفاتورة")).toBe("300");
  });
});
