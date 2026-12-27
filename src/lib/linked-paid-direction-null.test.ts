import { describe, expect, it } from "vitest";
import { invoiceBalance, linkedPaidToInvoice } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **السند المربوط بلا اتجاه** (٢٧ ديسمبر ٢٠٢٦، مينا على الشجرة المدموجة).
 *
 * سند صرف ١٠٠ على فاتورة شراء ⇒ الشاشة كانت بتقول «المدفوع −100» و«الباقي 600» بدل +100 و400.
 * السبب: السندات القديمة محفوظة `direction: null`، و`linkedPaidToInvoice` كانت بتقرا الخام
 * (`p.direction === "out"`)، واللي بتطلع `false` للمورد فبتخصم بدل ما تجمع. العميل كان شغال
 * بالصدفة لأن قاعدته (`!== "out"`) بتعتبر `null` = `in`.
 *
 * الإصلاح: الاتجاه بيتقرا بـ`directionOf` (الاتجاه الطبيعي للطرف لما يكون `null`). الاتجاه المكتوب
 * زي ما هو بالحرف — الأربع حالات تحت بتقفل السلوك القديم والجديد.
 */
const purchase = {
  id: "inv-p", company_id: "co", invoice_type: "purchase", party_id: "s-1", party_name: "مورد",
  total: 500, paid_amount: 0, discount: 0, subtotal: 500, created_at: "2026-12-01T10:00:00Z",
} as unknown as Invoice;

const sale = {
  id: "inv-s", company_id: "co", invoice_type: "credit_sale", party_id: "c-1", party_name: "عميل",
  total: 500, paid_amount: 0, discount: 0, subtotal: 500, created_at: "2026-12-01T10:00:00Z",
} as unknown as Invoice;

const voucher = (over: Partial<Record<string, unknown>>) =>
  ({
    id: "p-1", invoice_id: "inv-p", party_id: "s-1", party_type: "supplier",
    amount: 100, direction: null, created_at: "2026-12-01T10:05:00Z", ...over,
  }) as unknown as Payment;

describe("اتجاه السند المربوط: null بياخد الاتجاه الطبيعي للطرف", () => {
  it("سند صرف direction:null على فاتورة شراء ⇒ +100 (بيقلّل الباقي لـ400)", () => {
    const v = voucher({ direction: null });
    expect(linkedPaidToInvoice("inv-p", [v], "supplier")).toBe(100);
    const b = invoiceBalance(purchase, 0, [purchase], [v], "supplier");
    expect(b.remaining).toBe(400);
  });

  it("سند صرف direction:\"out\" على فاتورة شراء ⇒ +100 (زي ما كان)", () => {
    const v = voucher({ direction: "out" });
    expect(linkedPaidToInvoice("inv-p", [v], "supplier")).toBe(100);
    expect(invoiceBalance(purchase, 0, [purchase], [v], "supplier").remaining).toBe(400);
  });

  it("سند قبض direction:null على فاتورة عميل ⇒ +100", () => {
    const v = voucher({ invoice_id: "inv-s", party_id: "c-1", party_type: "customer", direction: null });
    expect(linkedPaidToInvoice("inv-s", [v], "customer")).toBe(100);
    expect(invoiceBalance(sale, 0, [sale], [v], "customer").remaining).toBe(400);
  });

  it("سند صرف على فاتورة عميل (استرداد) ⇒ −100 — السلوك ده مقصود", () => {
    const v = voucher({ invoice_id: "inv-s", party_id: "c-1", party_type: "customer", direction: "out" });
    expect(linkedPaidToInvoice("inv-s", [v], "customer")).toBe(-100);
    expect(invoiceBalance(sale, 0, [sale], [v], "customer").remaining).toBe(600);
  });

  it("سند من غير party_type خالص على فاتورة شراء بيتعامل كمورد", () => {
    const v = voucher({ party_type: undefined, direction: null });
    expect(linkedPaidToInvoice("inv-p", [v], "supplier")).toBe(100);
  });
});
