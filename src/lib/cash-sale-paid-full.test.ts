import { describe, expect, it } from "vitest";
import { agingBuckets, invoiceBalance } from "./accounting";
import type { Invoice } from "./types";

/**
 * **البيع النقدي القديم مدفوع بالكامل حتى لو `paid_amount = 0`** (٢٥ ديسمبر ٢٠٢٦، vc287).
 *
 * الفواتير الجاية من الاستيراد من البرنامج القديم بتتخزّن `paid_amount = 0` للنقدي، و`paidOnInvoice`
 * بتعتبره مدفوع. `agingBuckets` و`invoiceBalance` كانوا بيقروا `paid_amount` خام، فبيطلعوا **دين وهمي**
 * في التحصيلات و«آجل مستحق» بينما كارت العميل والكشف يقولوا صفر — رقمين لنفس الحساب.
 */
const now = new Date("2026-12-25T09:00:00Z");
const cash = (id: string, total: number, paid = 0): Invoice =>
  ({
    id,
    number: null,
    invoice_type: "cash_sale",
    party_id: "c1",
    party_name: "عميل",
    party_phone: null,
    subtotal: total,
    discount: 0,
    total,
    paid_amount: paid,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-20T09:00:00.000Z",
    invoice_items: [],
  }) as unknown as Invoice;

describe("بيع نقدي قديم بـ paid_amount = 0", () => {
  it("مابيطلعش دين في أعمار الديون", () => {
    const a = agingBuckets("c1", 0, [cash("i1", 300)], [], "customer", now);
    expect(a.d0_30).toBe(0);
    expect(a.owed).toBe(0);
  });

  it("الباقي من الفاتورة صفر وأثرها على الحساب صفر", () => {
    const b = invoiceBalance(cash("i1", 300), 0, [cash("i1", 300)], [], "customer");
    expect(b.remaining).toBe(0);
    expect(b.effect).toBe(0);
  });

  it("النقدي المدفوع فعلًا جزء منه بيسيب الباقي الصح", () => {
    const b = invoiceBalance(cash("i1", 300, 100), 0, [cash("i1", 300, 100)], [], "customer");
    expect(b.remaining).toBe(200);
  });
});
