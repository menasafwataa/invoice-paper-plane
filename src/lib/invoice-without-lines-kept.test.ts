import { describe, expect, it } from "vitest";
import { attachLinesToInvoices } from "./data";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **الفاتورة المستوردة بلا بنود ما تختفيش من التقرير** (٢٢ ديسمبر ٢٠٢٦).
 *
 * على مسار الجهاز، `attachLinesToInvoices` كانت بترمي أي فاتورة مالهاش سطور — فالمبيعات وعدد
 * الفواتير في التقرير أوفلاين أقل من الأونلاين. مسار السيرفر بيرجّعها بـ`invoice_items: []`،
 * و`buildReport` عندها فرع للي بلا بنود (بيحسب `subtotal`).
 */
const head = (id: string, total: number) =>
  ({ id, number: id, invoice_type: "credit_sale", total, subtotal: total, paid_amount: 0, created_at: "2026-12-20T10:00:00Z" }) as unknown as Invoice;

describe("فواتير بلا بنود في مسار الجهاز", () => {
  it("الفاتورة اللي ليها بنود واللي مالهاش الاتنين بيرجعوا", () => {
    const withLines = head("a", 100);
    const without = head("b", 200);
    const items = [{ id: "l1", invoice_id: "a", product_id: "p1", qty: 1, price: 100, total: 100 } as unknown as InvoiceItem];
    const out = attachLinesToInvoices([withLines, without], items, null);
    expect(out.map((i) => i.id)).toEqual(["a", "b"]);
    expect(out.find((i) => i.id === "b")?.invoice_items).toEqual([]);
  });

  it("ومفيش أي بنود خالص: الفواتير كلها بترجع فاضية البنود مش بتختفي", () => {
    const out = attachLinesToInvoices([head("a", 100), head("b", 200)], [], null);
    expect(out.length).toBe(2);
  });
});
