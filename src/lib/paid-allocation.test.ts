import { describe, expect, it } from "vitest";
import { allocatePaidToInvoices } from "./paid-allocation";
import type { Invoice, Payment } from "./types";

/**
 * **السند غير المربوط بيسدّ أقدم فاتورة** (٢٩ ديسمبر ٢٠٢٦). رصيد الطرف ما بيتغيّرش — اللي بيتغيّر
 * هو توزيع مدفوعاته على فواتيره، ووقت العرض بس.
 */
const inv = (id: string, at: string, total: number, paid = 0, type = "credit_sale"): Invoice =>
  ({ id, created_at: at, total, paid_amount: paid, invoice_type: type }) as unknown as Invoice;
const voucher = (id: string, amount: number, invoiceId: string | null = null): Payment =>
  ({ id, amount, invoice_id: invoiceId, paid_at: "2026-12-20T10:00:00Z" }) as unknown as Payment;

describe("توزيع المدفوعات على الفواتير", () => {
  it("سند ٣٠٠ على فاتورتين ٢٠٠ و٤٠٠: الأولى اتقفلت، والتانية باقي ٣٠٠", () => {
    const m = allocatePaidToInvoices(
      [inv("a", "2026-12-01T10:00:00Z", 200), inv("b", "2026-12-02T10:00:00Z", 400)],
      [voucher("v1", 300)],
    );
    expect(m.get("a")).toBe(200);
    expect(m.get("b")).toBe(100);
  });

  it("المربوط بالمعرّف مش من شغل الدالة دي: بيتحسب في مكانه", () => {
    const m = allocatePaidToInvoices(
      [inv("a", "2026-12-01T10:00:00Z", 200), inv("b", "2026-12-02T10:00:00Z", 400)],
      [voucher("v1", 250, "b")],
    );
    expect(m.size).toBe(0);
  });

  it("التوزيع ما بيعديش الباقي: سند ١٠٠٠ على فاتورة ٤٠٠ بيسدّها ويسيب الباقي", () => {
    const m = allocatePaidToInvoices([inv("a", "2026-12-01T10:00:00Z", 400)], [voucher("v1", 1000)]);
    expect(m.get("a")).toBe(400);
  });

  it("المدفوع على الفاتورة نفسها ما بيتحسبش مرتين", () => {
    const m = allocatePaidToInvoices([inv("a", "2026-12-01T10:00:00Z", 400, 300)], [voucher("v1", 500)]);
    expect(m.get("a")).toBe(100);
  });

  it("فاتورة نقدية أو مرتجع مش بتاخد توزيع", () => {
    const m = allocatePaidToInvoices(
      [inv("c", "2026-12-01T10:00:00Z", 400, 0, "cash_sale"), inv("r", "2026-12-02T10:00:00Z", 400, 0, "sale_return")],
      [voucher("v1", 500)],
    );
    expect(m.size).toBe(0);
  });
});
