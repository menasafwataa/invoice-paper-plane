import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * عيب #٣ من مراجعة المدفوعات (٢٢ ديسمبر ٢٠٢٦): رد الكاش في المرتجع كان بيتخصم مرتين — مرة من
 * `refund_cash` على الفاتورة، ومرة من سند الصرف اللي بيتكتب جوه نفس الحفظ. مرتجع ٢٠٠ كان بينزل
 * ٤٠٠ من «المحصّل».
 */

const ret = {
  id: "r1",
  invoice_type: "sale_return",
  total: 200,
  paid_amount: 0,
  refund_cash: 200,
  created_at: "2026-12-20T10:00:00Z",
  party_id: "c1",
  party_name: "عميل",
  invoice_items: [],
} as unknown as Invoice;

/**
 * **شكل السند اللي السيرفر بيكتبه فعلًا** (٢٥ ديسمبر ٢٠٢٦): مبلغ **سالب** واتجاه `in` —
 * `20261212120000_return_refund_kind.sql:190-193`. التست كان مكتوب بمبلغ موجب واتجاه `out` (شكل
 * قديم)، وشرط الاستثناء في `buildReport` بيتعرّف على السالب، فكان بيفشل على كود سليم.
 */
const refundVoucher = {
  id: "p1",
  party_type: "customer",
  party_id: "c1",
  amount: -200,
  direction: "in",
  created_at: "2026-12-20T10:00:00Z",
} as unknown as Payment;

/**
 * **بيع نقدي في نفس الفترة** (٣١ ديسمبر ٢٠٢٦): «المحصّل» بقى **ما ينزلش تحت الصفر** (٢٥ ديسمبر) —
 * مرتجع لوحده كان بيطلّع ‎-٢٠٠‎ وده اتقفل عند ٠ بقرار مقصود، والرد ليه سطره (`refundCash`). عشان
 * الحارس يقيس اللي هو مكتوب له (التخصم **مرة واحدة** مش مرتين) بقى فيه بيع ٥٠٠ في نفس الفترة:
 * المحصّل الصح = ٥٠٠ − ٢٠٠ = ٣٠٠. لو الرد اتخصم مرتين يبقى ١٠٠.
 */
const cashSale = {
  id: "s1",
  invoice_type: "cash_sale",
  total: 500,
  paid_amount: 500,
  refund_cash: null,
  created_at: "2026-12-19T10:00:00Z",
  party_id: "c1",
  party_name: "عميل",
  invoice_items: [],
} as unknown as Invoice;

describe("رد الكاش في المرتجع", () => {
  it("بيتخصم مرة واحدة: المحصّل ينزل ٢٠٠ مش ٤٠٠", () => {
    const report = buildReport(
      [cashSale, ret],
      [],
      [],
      "all",
      new Date("2026-12-21T00:00:00Z"),
      [refundVoucher],
    );
    expect(report.cashIn).toBe(300);
    expect(report.refundCash).toBe(200);
  });

  it("مرتجع لوحده ما ينزّلش المحصّل تحت الصفر، والرد باين في سطره", () => {
    const report = buildReport([ret], [], [], "all", new Date("2026-12-21T00:00:00Z"), [refundVoucher]);
    expect(report.cashIn).toBe(0);
    expect(report.refundCash).toBe(200);
  });
});
