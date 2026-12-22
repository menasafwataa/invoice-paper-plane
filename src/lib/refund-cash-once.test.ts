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

const refundVoucher = {
  id: "p1",
  party_type: "customer",
  party_id: "c1",
  amount: 200,
  direction: "out",
  created_at: "2026-12-20T10:00:00Z",
} as unknown as Payment;

describe("رد الكاش في المرتجع", () => {
  it("بيتخصم مرة واحدة: المحصّل ينزل ٢٠٠ مش ٤٠٠", () => {
    const report = buildReport(
      [ret],
      [],
      [],
      "all",
      new Date("2026-12-21T00:00:00Z"),
      [refundVoucher],
    );
    expect(report.cashIn).toBe(-200);
    expect(report.refundCash).toBe(200);
  });
});
