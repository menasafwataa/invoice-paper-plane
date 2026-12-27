import { describe, expect, it } from "vitest";
import { cashRefundCases } from "./cash-refund-audit";
import type { Invoice, Party, Payment } from "./types";

/**
 * **«فحص الأرصدة» ما يخترعش عجز** (٢٧ ديسمبر ٢٠٢٦).
 *
 * الحالة المقيسة: عميل رصيده النهائي **صفر** صح — فاتورة +٤٥٠ · مدفوع −٤٥٠ · مرتجع بيع −١٠٠ ·
 * ردّ كاش +١٠٠ — والشاشة كانت تقول «الصح −٢٠٠ · الفرق −٢٠٠». السبب: معادلة ثابتة (`today − 2×cash`)
 * بتفترض إن السند مكتوب بإشارة غلط. القاعدة الجديدة: «الصح» من اتجاه السند الفعلي، ومفيش صف
 * بيتعرض لو مفيش فرق حقيقي.
 */
const inv = (o: Record<string, unknown>) =>
  ({
    id: "x", company_id: "co", party_id: "c1", party_name: "عميل", discount: 0,
    paid_amount: 0, created_at: "2026-12-10T10:00:00Z", invoice_items: [], ...o,
  }) as unknown as Invoice;
const pay = (o: Record<string, unknown>) =>
  ({
    id: "v", party_type: "customer", party_id: "c1", amount: 0, direction: null,
    created_at: "2026-12-10T12:00:00Z", ...o,
  }) as unknown as Payment;
const customer = { id: "c1", name: "عميل", kind: "customer", opening_balance: 0 } as unknown as Party;

const sale = inv({ id: "s1", number: "1", invoice_type: "cash_sale", total: 450, paid_amount: 450 });
const ret = inv({
  id: "r1", number: "2", invoice_type: "sale_return", total: 100, refund_kind: "cash",
  refund_cash: 100, ref_invoice_id: "s1",
});
const paid = pay({ id: "v1", amount: -450, direction: "in", invoice_id: "s1" });
/** السند الصح: الكاش اللي رجع للعميل — بيخصم من الرصيد (أثره −١٠٠). */
const refundRight = pay({ id: "v2", amount: 100, direction: "in", invoice_id: "r1" });
/** السند بالإشارة المقلوبة (زي ما السيرفر بيكتبه: `amount = -refund` بلا اتجاه) — بيزوّد. */
const refundFlipped = pay({ id: "v2", amount: -100, direction: "in", invoice_id: "r1" });

describe("فحص الأرصدة: مرتجع كاش", () => {
  it("السند مكتوب صح ⇒ مفيش فرق ومفيش صف ومفيش «إجمالي فرق»", () => {
    const out = cashRefundCases({ invoices: [sale, ret], payments: [paid, refundRight], customers: [customer] });
    expect(out.rows).toEqual([]);
    expect(out.totalDiff).toBe(0);
  });

  it("السند بإشارة مقلوبة ⇒ فرق ٢ × الكاش بالظبط", () => {
    const out = cashRefundCases({ invoices: [sale, ret], payments: [paid, refundFlipped], customers: [customer] });
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.cash).toBe(100);
    expect(Math.abs(out.rows[0]!.diff)).toBe(200);
  });

  it("مفيش سند مربوط بالمرتجع ⇒ مفيش رقم مخترع", () => {
    const out = cashRefundCases({ invoices: [sale, ret], payments: [paid], customers: [customer] });
    expect(out.rows).toEqual([]);
    expect(out.totalDiff).toBe(0);
  });
});
