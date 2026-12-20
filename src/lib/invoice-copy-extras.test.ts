import { describe, expect, it } from "vitest";
import { fixedTaxFor, reconcileTaxLine } from "@/lib/invoice-tax-line";
import { invoiceExtras, type Invoice } from "@/lib/types";

/**
 * **نسخ الفاتورة بينقل الرسوم الإضافية** (٢٠ ديسمبر ٢٠٢٦): فاتورة ٣٠٠ + ضريبة ٣٧٫٨١ كانت بتتنسخ
 * بـ٣٠٠، لأن `fixedTax` كان بيتقرا من `editing` بس والـeffect بيشيل سطر الضريبة لما يكون فاضي.
 */
const round2 = (n: number) => Math.round(n * 100) / 100;

function screenTotal(source: Invoice, copied: Invoice | null) {
  const subtotal = round2((source.invoice_items ?? []).reduce((s, i) => s + Number(i.total || 0), 0));
  const fixedTax = fixedTaxFor({ editing: null, copying: copied });
  const extras = reconcileTaxLine(
    invoiceExtras(source).map((e) => ({ name: e.name, amount: Number(e.amount) })),
    { isReturn: false, fixedTax, returnTax: null },
  );
  const extraTotal = round2(extras.reduce((s, e) => s + e.amount, 0));
  return { total: round2(subtotal + extraTotal), extraTotal, extras };
}

describe("نسخ فاتورة فيها ضريبة", () => {
  const source = {
    id: "inv-1",
    invoice_type: "cash_sale",
    subtotal: 300,
    discount: 0,
    extra_charges: [{ name: "ضريبة القيمة المضافة 14%", amount: 37.81 }],
    invoice_items: [{ id: "l1", product_name: "بند", qty: 1, price: 300, discount: 0, total: 300 }],
  } as unknown as Invoice;

  it("النسخة فيها الرسوم ٣٧٫٨١ والإجمالي ٣٣٧٫٨١ مش ٣٠٠", () => {
    const r = screenTotal(source, source);
    expect(r.extraTotal).toBe(37.81);
    expect(r.total).toBe(337.81);
    expect(r.extras).toHaveLength(1);
  });

  it("من غير نسخ (فاتورة جديدة من الصفر) مفيش سطر ضريبة بيتضاف لوحده", () => {
    const r = screenTotal(source, null);
    expect(r.extraTotal).toBe(0);
    expect(r.total).toBe(300);
  });
});
