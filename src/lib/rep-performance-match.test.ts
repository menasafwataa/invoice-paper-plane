import { describe, expect, it } from "vitest";
import { buildReport } from "./accounting";
import { repPerformance } from "./rep-performance";
import type { Invoice, Payment } from "./types";

const DAY = "2026-12-20";

const sale = {
  id: "inv-1",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 400,
  subtotal: 1000,
  created_at: `${DAY}T09:00:00.000Z`,
  created_by: "u1",
  party_id: "c1",
  party_type: "customer",
  invoice_items: [],
} as unknown as Invoice;

const back = {
  id: "inv-2",
  invoice_type: "sale_return",
  total: 200,
  refund_cash: 200,
  paid_amount: 0,
  subtotal: 200,
  created_at: `${DAY}T10:00:00.000Z`,
  created_by: "u1",
  party_id: "c1",
  party_type: "customer",
  ref_invoice_id: "inv-1",
  invoice_items: [],
} as unknown as Invoice;

const voucher = {
  id: "pay-1",
  party_type: "customer",
  party_id: "c1",
  direction: "in",
  amount: 100,
  created_at: `${DAY}T11:00:00.000Z`,
  created_by: "u1",
} as unknown as Payment;

describe("أداء المناديب = تقرير المبيعات: نفس المستندات، نفس الرقم", () => {
  const invoices = [sale, back];
  const payments = [voucher];

  it("السؤال المرجعي: صافي ٨٠٠ وتحصيل ٣٠٠ — مش ٥٠٠", () => {
    const [rep] = repPerformance({ memberIds: ["u1"], invoices, payments, fromDay: DAY, toDay: DAY });
    expect(rep!.netSales).toBe(800);
    expect(rep!.collected).toBe(300);
  });

  it("ونفس الأرقام من buildReport (اللي شاشة المبيعات بتقرا منه)", () => {
    const r = buildReport(invoices, [], [], "all", new Date(), payments);
    expect(r.sales).toBe(1000);
    expect(r.returns).toBe(200);
    expect(r.cashIn).toBe(300);
  });

  it("مرتجع من غير رد كاش: التحصيل ما بينزلش بالمرتجع", () => {
    const noCash = { ...back, refund_cash: 0 } as unknown as Invoice;
    const [rep] = repPerformance({ memberIds: ["u1"], invoices: [sale, noCash], payments, fromDay: DAY, toDay: DAY });
    expect(rep!.collected).toBe(500);
    expect(rep!.netSales).toBe(800);
  });

  it("سند مش بتاعه ما بيتحسبش عليه", () => {
    const other = { ...voucher, id: "pay-2", created_by: "u2" } as unknown as Payment;
    const [rep] = repPerformance({ memberIds: ["u1"], invoices, payments: [voucher, other], fromDay: DAY, toDay: DAY });
    expect(rep!.collected).toBe(300);
  });
});
