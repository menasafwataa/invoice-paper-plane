import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import type { Invoice, Payment } from "./types";

const inv = (o: Partial<Invoice>): Invoice =>
  ({
    id: o.id ?? Math.random().toString(36),
    invoice_type: "purchase",
    party_id: "s1",
    party_name: "مورد",
    total: 0,
    paid_amount: 0,
    subtotal: 0,
    discount: 0,
    created_at: "2026-12-10T10:00:00",
    invoice_items: [],
    ...o,
  }) as unknown as Invoice;

const pay = (o: Partial<Payment>): Payment =>
  ({
    id: o.id ?? Math.random().toString(36),
    party_type: "supplier",
    party_id: "s1",
    amount: 0,
    direction: "out",
    created_at: "2026-12-10T10:00:00",
    ...o,
  }) as unknown as Payment;

/**
 * «مدفوعات للموردين» كان بيجمع سندات الصرف بس، فشراء نقدي مدفوع كامل كان يطلع صفر والفرق يبان
 * كأنه آجل (٢٠ ديسمبر ٢٠٢٦). القاعدة بقت زي جانب العملاء: paid_amount على فواتير الشراء + السندات.
 */
describe("مدفوعات للموردين", () => {
  it("فاتورة شراء ٤٥٠ مدفوعة كاش: المدفوع ٤٥٠", () => {
    const r = buildReport([inv({ total: 450, paid_amount: 450 })], [], [], "all", new Date());
    expect(r.purchases).toBe(450);
    expect(r.supplierPaid).toBe(450);
  });

  it("سند صرف لوحده لسه بيتحسب", () => {
    const r = buildReport([inv({ total: 450, paid_amount: 0 })], [], [], "all", new Date(), [pay({ amount: 200 })]);
    expect(r.supplierPaid).toBe(200);
  });

  it("فاتورة مدفوعة + سند زيادة: الاتنين", () => {
    const r = buildReport([inv({ total: 900, paid_amount: 400 })], [], [], "all", new Date(), [pay({ amount: 100 })]);
    expect(r.supplierPaid).toBe(500);
  });

  it("مرتجع شراء اتردّ منه فلوس: بينزل من المدفوع", () => {
    const r = buildReport(
      [inv({ id: "p", total: 450, paid_amount: 450 }), inv({ id: "r", invoice_type: "purchase_return", total: 100, paid_amount: 100 })],
      [],
      [],
      "all",
      new Date(),
    );
    expect(r.supplierPaid).toBe(350);
  });

  it("مرتجع شراء كاش: الكاش في refund_cash مش في paid_amount (اللي بيسيب ٤٥٠)", () => {
    // `paidAmountOnSave` بترجّع صفر لأي مرتجع، فالكاش اللي رجع من المورد في `refund_cash` بس.
    const r = buildReport(
      [
        inv({ id: "p", total: 450, paid_amount: 450 }),
        inv({ id: "r", invoice_type: "purchase_return", total: 150, paid_amount: 0, refund_kind: "cash", refund_cash: 150 }),
      ],
      [],
      [],
      "all",
      new Date(),
    );
    expect(r.supplierPaid).toBe(300);
    expect(r.purchaseReturns).toBe(150);
  });
});
