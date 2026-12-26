import { describe, expect, it } from "vitest";
import { partyBalanceMapOf } from "./pending";
import type { Invoice, Party, Payment } from "./types";

/**
 * الرصيد اللي على الشاشة بيتحسب من مستندات الجهاز، ومش محتاج صفوف `party_balances` عشان يظهر.
 *
 * ده شرط مينا (٢١ ديسمبر ٢٠٢٦): «القراءة من الجهاز أولًا، دايمًا»، والسيرفر للمقارنة بس — ولو
 * اختلف، الجهاز يكسب. الاختبار على الدالة اللي بتبني الخريطة، مش على الشاشة.
 */
const party = (id: string): Party => ({ id, name: id, opening_balance: 0 }) as unknown as Party;
/**
 * **آجل مش نقدي** (٢٦ ديسمبر ٢٠٢٦): قاعدة ٢٥ ديسمبر إن البيع النقدي القديم اللي `paid_amount` بتاعه
 * صفر **مدفوع بالكامل** (عشان ما تتحوّلش فواتير قديمة لمديونية). ففاتورة نقدية في الاختبار كانت
 * بتطلع أثر صفر — والاختبار يقصد «على العميل فلوس»، ودي حالة الآجل.
 */
const invoice = (id: string, total: number): Invoice =>
  ({ id, party_id: "c1", invoice_type: "credit_sale", total, paid_amount: 0, created_at: "2026-12-21T10:00:00Z" }) as unknown as Invoice;

const build = (server: unknown) =>
  partyBalanceMapOf({
    server: server as never,
    serverInvoices: [invoice("i1", 500), invoice("i2", 700)],
    serverPayments: [] as Payment[],
    customers: [party("c1")],
    suppliers: [],
    counts: null,
    queue: [],
    writes: [],
  });

describe("الرصيد من الجهاز وحده", () => {
  it("بيرجّع رقم المستندات ولو صفوف السيرفر ما وصلتش", () => {
    const view = build(undefined);
    expect(view.map.get("customer:c1")).toBe(1200);
  });

  it("لو السيرفر قال رقم مختلف، المعروض يفضل رقم الجهاز", () => {
    const view = build({ rows: [{ party_type: "customer", party_id: "c1", balance: 999 }], withOpening: true });
    expect(view.map.get("customer:c1")).toBe(1200);
  });
});
