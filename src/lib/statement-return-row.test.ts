import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import type { Invoice } from "./types";

/**
 * **المرتجع في الكشف ما يطلعش صفر** (٢٥ ديسمبر ٢٠٢٦، مقاس على vc304).
 *
 * فاتورة نقدية ٢٠٠ (مدفوعة كاش) → مرتجع ٢٠٠ «ردّ الكاش للعميل». الكشف طلع:
 * `فاتورة نقدية 00001 +200` · `مدفوع مع الفاتورة 00001 −200` · **`مرتجع بيع 00002 ٠`**
 *
 * الرصيد النهائي صح (٠)، بس الحركة مسجّلة صفر: المستند في القايمة ومش في الكشف.
 * `returnCredit` بترجّع الصافي (٢٠٠ − ٢٠٠)، فالسطر بيتولد بصفر.
 */
const sale = (over: Partial<Invoice>): Invoice =>
  ({
    id: "i1",
    number: "00001",
    invoice_type: "cash_sale",
    party_id: "c1",
    party_name: "عميل تجريبي",
    subtotal: 200,
    discount: 0,
    total: 200,
    paid_amount: 200,
    payment_recorded: true,
    notes: null,
    stock_applied: false,
    created_at: "2026-12-25T08:00:00Z",
    ...over,
  }) as unknown as Invoice;

const cashReturn = (over: Partial<Invoice> = {}): Invoice =>
  sale({
    id: "r1",
    number: "00002",
    invoice_type: "sale_return",
    total: 200,
    paid_amount: 0,
    refund_kind: "cash",
    refund_cash: 200,
    created_at: "2026-12-25T08:05:00Z",
    ...over,
  });

describe("مرتجع بيع ٢٠٠ ردّ كاش للعميل", () => {
  const rows = statementRows("c1", 0, [sale({}), cashReturn()], [], "customer");

  it("المرتجع بيبان بقيمته ٢٠٠ — مش صفر", () => {
    const ret = rows.find((r) => r.label.includes("مرتجع"));
    expect(ret).toBeTruthy();
    expect(ret!.credit).toBe(200);
  });

  it("والكاش اللي رجع سطر لوحده ٢٠٠", () => {
    const cash = rows.find((r) => r.label.includes("ردّ كاش"));
    expect(cash).toBeTruthy();
    expect(cash!.debit).toBe(200);
  });

  it("مفيش سطر فاضي (مدين ودائن صفر)", () => {
    for (const r of rows) expect(r.debit + r.credit).toBeGreaterThan(0);
  });

  it("والرصيد الختامي زي الأول: باع ٢٠٠ ورجّع ٢٠٠ = ٠", () => {
    expect(rows[rows.length - 1]!.balance).toBe(0);
  });
});

describe("مرتجع بإشعار دائن (مفيش كاش رجع)", () => {
  const rows = statementRows("c1", 0, [sale({}), cashReturn({ refund_kind: "account", refund_cash: 0 })], [], "customer");

  it("سطر واحد بقيمة المرتجع", () => {
    const ret = rows.filter((r) => r.label.includes("مرتجع"));
    expect(ret).toHaveLength(1);
    expect(ret[0]!.credit).toBe(200);
    expect(rows.some((r) => r.label.includes("ردّ كاش"))).toBe(false);
  });

  it("والرصيد بقى −٢٠٠ (العميل ليه عندنا)", () => {
    expect(rows[rows.length - 1]!.balance).toBe(-200);
  });
});
