import { describe, expect, it } from "vitest";
import { devicePartyBalances } from "./party-balances";
import { displayedBalance } from "./accounting";

/**
 * **إشارة الرصيد الافتتاحي** (٢٠ ديسمبر ٢٠٢٦).
 *
 * موجب = العميل مدين لنا، سالب = ليه عندنا. الخريطة (`party-balances.ts:57`) والكشف
 * (`accounting.ts:342`) وفاتورة البيع (`pending.ts:106` كلهم بنفس الاتجاه، والحارس ده بيثبّت
 * الاتجاهين مع بعض عشان ما نرجعش نصلح واحد ونكسر التاني.
 */
const party = (opening: number) => ({ id: "c1", name: "عميل", opening_balance: opening }) as never;
const sale = (total: number) =>
  ({ id: "i1", party_id: "c1", invoice_type: "credit_sale", total, paid_amount: 0, created_at: "2026-12-01T00:00:00.000Z", invoice_items: [] }) as never;

describe("إشارة الرصيد الافتتاحي", () => {
  it("عميل مدين: افتتاحي ١٠٠ + فاتورة آجل ٢٠٠ ⇒ ٣٠٠", () => {
    const map = devicePartyBalances({ customers: [party(100)], suppliers: [], invoices: [sale(200)], payments: [] });
    expect(map.get("customer:c1")).toBe(300);
    expect(displayedBalance({ map, withOpening: true, disagreements: [], missingDocs: 0 } as never, "customer", "c1", 100, undefined)).toBe(300);
  });

  it("عميل ليه عندنا ٢٠٠: الرصيد −٢٠٠، ولو كتب ١٠٠ يبقى −١٠٠", () => {
    const map = devicePartyBalances({ customers: [party(-200)], suppliers: [], invoices: [], payments: [] });
    expect(map.get("customer:c1")).toBe(-200);
    const view = { map, withOpening: true, disagreements: [], missingDocs: 0 } as never;
    expect(displayedBalance(view, "customer", "c1", -200, undefined)).toBe(-200);
    // الصف لسه −٢٠٠ والمستخدم كتب ١٠٠ ⇒ الفرق +٣٠٠ ⇒ ١٠٠ (العميل بقى مدين ١٠٠).
    expect(displayedBalance(view, "customer", "c1", -200, 100)).toBe(100);
  });
});
