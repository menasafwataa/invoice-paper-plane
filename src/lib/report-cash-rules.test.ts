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
