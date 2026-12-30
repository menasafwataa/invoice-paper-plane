import { describe, expect, it } from "vitest";
import { allocatePaidToInvoices } from "./paid-allocation";
import type { Invoice, Payment } from "./types";

/**
 * **سند فاتورته اتمسحت لازم يفضل يدفع** (٣٠ ديسمبر ٢٠٢٦).
 *
 * `if (target) continue;` منع التسريب (سند مربوط بفاتورة طرف تاني) بس كان بيبلع سند الفاتورة
 * **المتمسوحة**: الفلوس تختفي من الحساب و«الباقي» على باقي فواتير الطرف يتضخّم.
 * القاعدة الصح: مربوط بفاتورة **موجودة** ⇒ بيتحسب في مكانه. مربوط بفاتورة **مش موجودة** ⇒ حوض الطرف.
 */

const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "a",
    number: "1001",
    invoice_type: "credit_sale",
    party_id: "p1",
    total: 500,
    paid_amount: 0,
    created_at: "2026-12-01T10:00:00+00:00",
    ...over,
  }) as unknown as Invoice;

const pay = (over: Partial<Payment>): Payment =>
  ({
    id: "v1",
    amount: 300,
    party_id: "p1",
    invoice_id: null,
    created_at: "2026-12-02T10:00:00+00:00",
    ...over,
  }) as unknown as Payment;

describe("allocatePaidToInvoices: سند الفاتورة المتمسوحة", () => {
  it("سند مربوط بفاتورة متمسوحة بيدفع فواتير نفس الطرف", () => {
    const m = allocatePaidToInvoices([inv({})], [pay({ invoice_id: "deleted-1" })]);
    expect(m.get("a")).toBe(300);
  });

  it("نفس السند لفواتير طرف تاني مايدفعش ولا مليم", () => {
    const m = allocatePaidToInvoices([inv({})], [pay({ party_id: "p2", invoice_id: "deleted-1" })]);
    expect(m.get("a") ?? 0).toBe(0);
  });

  it("سند مربوط بفاتورة موجودة مايدخلش الحوض (مايتحسبش مرتين)", () => {
    const a = inv({ id: "a", total: 500 });
    const b = inv({ id: "b", total: 400, created_at: "2026-12-02T10:00:00+00:00" });
    const m = allocatePaidToInvoices([a, b], [pay({ invoice_id: "a" })]);
    // المربوط بيتحسب في `linkedPaidToInvoice`؛ هنا مايظهرش ولا في الحوض.
    expect(m.get("a") ?? 0).toBe(0);
    expect(m.get("b") ?? 0).toBe(0);
  });
});
