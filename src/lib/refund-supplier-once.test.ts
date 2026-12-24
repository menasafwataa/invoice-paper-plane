import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **ردّ كاش مرتجع الشراء بيتخصم مرة واحدة** (٢٥ ديسمبر ٢٠٢٦): السيرفر بيكتب سند المورد بمبلغ موجب
 * واتجاه `in`، والمرتجع شايل `refund_cash`. قبل الإصلاح كان الاتنين بيتخصموا: مرتجع ٢٠٠ بكاش ٢٠٠
 * كان ينقص «المدفوع للموردين» ٤٠٠.
 */
const pr = {
  id: "pr1",
  invoice_type: "purchase_return",
  total: 200,
  paid_amount: 0,
  refund_cash: 200,
  created_at: "2026-12-20T10:00:00Z",
  party_id: "s1",
  party_name: "مورد",
  invoice_items: [],
} as unknown as Invoice;

const refundVoucher = {
  id: "p1",
  party_type: "supplier",
  party_id: "s1",
  amount: 200,
  direction: "in",
  created_at: "2026-12-20T10:00:00Z",
} as unknown as Payment;

const report = (payments: Payment[], invoices: Invoice[] = [pr]) =>
  buildReport(invoices, [], [], "all", new Date("2026-12-21T00:00:00Z"), payments);

describe("ردّ كاش مرتجع الشراء", () => {
  it("بيتخصم مرة واحدة: ٢٠٠ مش ٤٠٠", () => {
    expect(report([refundVoucher]).supplierPaid).toBe(-200);
  });

  it("السند اليدوي (استرداد من مورد بلا مرتجع) بيفضل محسوب", () => {
    expect(report([refundVoucher], []).supplierPaid).toBe(-200);
  });

  it("مرتجع بلا سند على الجهاز ⇒ برضه ٢٠٠ (الفاتورة هي المسار)", () => {
    expect(report([]).supplierPaid).toBe(-200);
  });
});
