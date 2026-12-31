import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import type { Invoice } from "./types";

const inv = (o: Partial<Invoice>): Invoice =>
  ({
    id: o.id ?? Math.random().toString(36),
    invoice_type: "cash_sale",
    party_id: "c1",
    party_name: "عميل",
    total: 0,
    paid_amount: 0,
    subtotal: 0,
    discount: 0,
    created_at: "2026-12-10T10:00:00",
    invoice_items: [],
    ...o,
  }) as unknown as Invoice;

/**
 * قرار مينا (٢٠ ديسمبر ٢٠٢٦): «الفاتورة النقدي بتساوي قيمة الفاتورة كاملة» — البيع النقدي من
 * إجمالي الفاتورة، والمحصّل من المدفوع، وكاش المرتجع سطر لوحده مخصوم من المحصّل.
 */
describe("البيع النقدي والمحصّل", () => {
  it("نقدي ١٠٠٠ مدفوع ١٢٠٠: بيع نقدي ١٠٠٠ · محصّل ١٢٠٠", () => {
    const r = buildReport([inv({ invoice_type: "cash_sale", total: 1000, paid_amount: 1200 })], [], [], "all", new Date());
    expect(r.cashSales).toBe(1000);
    expect(r.cashIn).toBe(1200);
    expect(r.sales).toBe(1000);
  });

  it("مرتجع ١٠٠٠ اتردّ منه ٢٠٠ كاش: «رد كاش لعميل» ٢٠٠ والمحصّل ناقصهم", () => {
    const r = buildReport(
      [
        inv({ id: "s", invoice_type: "cash_sale", total: 1000, paid_amount: 1000 }),
        inv({ id: "r", invoice_type: "sale_return", total: 1000, refund_kind: "cash", refund_cash: 200 }),
      ],
      [],
      [],
      "all",
      new Date(),
    );
    expect(r.cashSales).toBe(1000);
    expect(r.refundCash).toBe(200);
    // ١٠٠٠ اتحصّلوا − ٢٠٠ رجعوا كاش
    expect(r.cashIn).toBe(800);
    expect(r.returns).toBe(1000);
  });

  it("مرتجع بإشعار دائن (من غير كاش): مفيش «رد كاش» والمحصّل ما بيتغيّرش", () => {
    const r = buildReport(
      [
        inv({ id: "s", invoice_type: "cash_sale", total: 1000, paid_amount: 1000 }),
        inv({ id: "r", invoice_type: "sale_return", total: 1000, refund_kind: "credit", refund_cash: null }),
      ],
      [],
      [],
      "all",
      new Date(),
    );
    expect(r.refundCash).toBe(0);
    expect(r.cashIn).toBe(1000);
  });
});

/**
 * **عيب ٣٤٥ (٢٤ ديسمبر ٢٠٢٦): الكاش الواحد بيتخصم مرتين من «إجمالي المحصّل من العملاء».**
 *
 * حفظ المرتجع الكاش بيكتب سند صرف بمبلغ سالب للعميل في نفس الحفظ، والمرتجع نفسه شايل `refund_cash`.
 * سطر المرتجع بيخصم الكاش من المحصّل، والسند السالب كان بيتعدّ تحصيل بالسالب كمان ⇒ المحصّل ينقص
 * ضعف الرد. الرقم على الشاشة كان بيتغيّر لوحده لما السند يوصل.
 */
describe("رد الكاش بيتخصم مرة واحدة", () => {
  const refundVoucher = (amount: number) =>
    ({ id: "v1", party_type: "customer", party_id: "c1", amount, direction: null, created_at: "2026-12-10T10:00:00" }) as never;

  it("مرتجع ٣٠ على فاتورة مدفوعة ١٠: «رد كاش» ١٠ والمحصّل ناقص ١٠ بالظبط", () => {
    const invoices = [
      inv({ id: "s", invoice_type: "cash_sale", total: 30, paid_amount: 30 }),
      inv({ id: "s2", invoice_type: "credit_sale", total: 30, paid_amount: 10 }),
      inv({ id: "r", invoice_type: "sale_return", total: 30, refund_kind: "cash", refund_cash: 10, ref_invoice_id: "s2" }),
    ];
    // ٤٠ اتحصّلوا − ١٠ رجعوا كاش = ٣٠
    const withoutVoucher = buildReport(invoices, [], [], "all", new Date());
    expect(withoutVoucher.refundCash).toBe(10);
    expect(withoutVoucher.cashIn).toBe(30);

    // والسند اللي السيرفر بيكتبه جوه نفس الحفظ ما يغيّرش الرقم
    const withVoucher = buildReport(invoices, [], [], "all", new Date(), [refundVoucher(-10)], undefined as never);
    expect(withVoucher.refundCash).toBe(10);
    expect(withVoucher.cashIn).toBe(30);
    expect(withVoucher.collections).toBe(0);
  });

  it("سند استرداد يدوي (اتجاه out) لسه بيتخصم — من الصافي، وفي خانته", () => {
    /**
     * **٢٧ ديسمبر ٢٠٢٦ (`accounting.ts:1255`)**: سند `out` للعميل بيتحسب في `customerPaid` مش
     * بالسالب على التحصيلات. الرقم اللي المستخدم بيشوفه (الصافي) زي ما هو: ١٠٠ − ١٥ = ٨٥.
     */
    const manual = { id: "m1", party_type: "customer", party_id: "c1", amount: 15, direction: "out", created_at: "2026-12-10T10:00:00" } as never;
    const r = buildReport([inv({ invoice_type: "cash_sale", total: 100, paid_amount: 100 })], [], [], "all", new Date(), [manual], undefined as never);
    expect(r.cashIn).toBe(100);
    expect(r.customerPaid).toBe(15);
    expect(r.cashIn - r.customerPaid).toBe(85);
  });
});
