import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import type { Invoice } from "./types";

/**
 * **المحصّل ما ينزلش تحت الصفر** (٢٥ ديسمبر ٢٠٢٦).
 *
 * مرتجع بيع ١٥٠ كاش لعميل رصيده صفر، من غير أي تحصيل: التقارير كانت بتقول
 * «إجمالي المحصّل من العملاء = −١٥٠»، ومفيش سطر يفسّر الرقم السالب.
 */
const now = new Date("2026-12-25T09:00:00Z");
const ret = {
  id: "r1",
  number: "00002",
  invoice_type: "sale_return",
  party_id: "c1",
  party_name: "عميل",
  party_phone: null,
  subtotal: 150,
  discount: 0,
  total: 150,
  paid_amount: 0,
  refund_cash: 150,
  notes: null,
  stock_applied: true,
  created_at: "2026-12-24T09:00:00.000Z",
  invoice_items: [],
} as unknown as Invoice;

describe("مرتجع كاش من غير تحصيل", () => {
  it("المحصّل صفر مش سالب، والرد ظاهر في سطره", () => {
    const r = buildReport([ret], [], [], "month", now);
    expect(r.cashIn).toBe(0);
    expect(r.refundCash).toBe(150);
  });
});
