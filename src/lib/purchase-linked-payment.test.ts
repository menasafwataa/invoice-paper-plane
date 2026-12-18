import { describe, expect, it } from "vitest";
import { invoiceBalance, linkedPaidToInvoice } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **سند الدفع المربوط بفاتورة شراء** (مراجعة الفلوس، ١٩ ديسمبر ٢٠٢٦).
 *
 * فلتر `direction !== "out"` كان مكتوب للعميل بس. سند دفع المورد اتجاهه `out`، فكان بيتجاهَل:
 * فاتورة شراء ٥٬٠٠٠ مدفوع ٢٬٠٠٠ + سند ٢٬٠٠٠ مربوط بيها كانت تقول «الباقي ٣٬٠٠٠» والصح ١٬٠٠٠،
 * ورصيد المورد في القايمة ١٬٠٠٠. وسند الاسترداد كان بيقلّل الباقي بدل ما يزوّده.
 */
const purchase = {
  id: "inv-1", company_id: "co", invoice_type: "purchase", party_id: "s-1", party_name: "مورد",
  total: 5000, paid_amount: 2000, discount: 0, subtotal: 5000, created_at: "2026-12-01T10:00:00Z",
} as unknown as Invoice;
const pay = (id: string, amount: number, direction: "in" | "out") =>
  ({ id, invoice_id: "inv-1", party_id: "s-1", party_type: "supplier", amount, direction, created_at: "2026-12-01T10:05:00Z" }) as unknown as Payment;

describe("سند مربوط بفاتورة شراء", () => {
  it("سند الدفع (out) بيقلّل الباقي", () => {
    expect(linkedPaidToInvoice("inv-1", [pay("p-1", 2000, "out")], "supplier")).toBe(2000);
    const b = invoiceBalance(purchase, 0, [purchase], [pay("p-1", 2000, "out")], "supplier");
    expect(b.remaining).toBe(1000);
  });

  it("سند استرداد من المورد (in) بيزوّد الباقي بدل ما يقلّله", () => {
    expect(linkedPaidToInvoice("inv-1", [pay("p-2", 500, "in")], "supplier")).toBe(-500);
    const b = invoiceBalance(purchase, 0, [purchase], [pay("p-2", 500, "in")], "supplier");
    expect(b.remaining).toBe(3500);
  });

  it("العميل زي ما هو: القبض (in) بيقلّل والاسترداد (out) بيزوّد", () => {
    expect(linkedPaidToInvoice("inv-1", [pay("p-3", 400, "in")])).toBe(400);
    expect(linkedPaidToInvoice("inv-1", [pay("p-4", 200, "out")])).toBe(-200);
  });
});
