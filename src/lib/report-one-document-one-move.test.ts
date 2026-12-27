import { describe, expect, it } from "vitest";
import { buildReport, uniqueInvoicesByIdentity } from "./accounting";
import type { Invoice } from "./types";

/**
 * **مستند واحد = حركة واحدة — في التقرير كمان** (٢٧ ديسمبر ٢٠٢٦).
 *
 * العيب المقيس على اللايف (ديسمبر): ٦ فواتير بيع = ٣٬٠٥٠ (نقدي ١٢٥٠ · آجل ١٨٠٠) + مرتجع ١٠٠،
 * والتقرير كان يقول «بيع ٣٬١٥٠ · إجمالي الآجل ١٬٩٠٠ · صافي ٣٬٠٥٠» — كل رقم بيع **زايد ١٠٠**.
 *
 * السبب: `invoiceBalance` و`statementRows` وأرصدة الأطراف بيمرّوا على `uniqueInvoicesByIdentity`،
 * و`buildReport` ما كانش بيمر عليها. فنسخة الطابور ونسخة السيرفر لنفس المستند (معرّفين مختلفين،
 * رقم واحد) كانت بتتحسب مرتين في «بيع» و«إجمالي الآجل»، ومرة واحدة في الأرصدة.
 */
const inv = (o: Record<string, unknown>) =>
  ({
    id: "x", company_id: "co", party_id: "c1", party_name: "عميل", discount: 0,
    paid_amount: 0, created_at: "2026-12-10T10:00:00Z", invoice_items: [], ...o,
  }) as unknown as Invoice;

const cash = [
  inv({ id: "c1", number: "5001", invoice_type: "cash_sale", total: 450 }),
  inv({ id: "c2", number: "5002", invoice_type: "cash_sale", total: 300 }),
  inv({ id: "c3", number: "5003", invoice_type: "cash_sale", total: 500 }),
];
const credit = [
  inv({ id: "a1", number: "5004", invoice_type: "credit_sale", total: 1000 }),
  inv({ id: "a2", number: "5005", invoice_type: "credit_sale", total: 500 }),
  inv({ id: "a3", number: "5006", invoice_type: "credit_sale", total: 300 }),
];
const ret = inv({ id: "r1", number: "5007", invoice_type: "sale_return", total: 100 });
/** نسخة الجهاز لنفس فاتورة الآجل ١٠٠٠: معرّف محلي، نفس رقم المستند. */
const twin = inv({ id: "a1-local", number: "5004", invoice_type: "credit_sale", total: 1000 });

describe("التقرير: المستند الواحد حركة واحدة", () => {
  it("الحالة الحقيقية: ٦ فواتير + مرتجع ⇒ بيع ٣٠٥٠ · مرتجع ١٠٠ · صافي ٢٩٥٠", () => {
    const r = buildReport([...cash, ...credit, ret], [], [], "all");
    expect(r.sales).toBe(3050);
    expect(r.returns).toBe(100);
    expect(r.cashSales).toBe(1250);
    expect(r.creditSales).toBe(1800);
    expect(r.count).toBe(6);
    expect(r.sales - r.returns).toBe(2950);
  });

  it("نسخة الجهاز + نسخة السيرفر لنفس الرقم ⇒ مش بتتحسب مرتين", () => {
    const r = buildReport([...cash, ...credit, ret, twin], [], [], "all");
    expect(r.sales).toBe(3050);
    expect(r.creditSales).toBe(1800);
    expect(r.count).toBe(6);
  });

  it("مستندين مختلفين بنفس الرقم لنوعين مختلفين ⇒ الاتنين بيتحسبوا", () => {
    const buy = inv({ id: "p1", number: "5004", invoice_type: "purchase", party_id: "sup1", total: 700 });
    const r = buildReport([...credit, buy], [], [], "all");
    expect(r.sales).toBe(1800);
    expect(r.purchases).toBe(700);
  });

  it("اللي مالوش رقم فضل صف لوحده", () => {
    const a = inv({ id: "x1", invoice_type: "credit_sale", total: 200 });
    const b = inv({ id: "x2", invoice_type: "credit_sale", total: 200 });
    expect(uniqueInvoicesByIdentity([a, b])).toHaveLength(2);
    expect(buildReport([a, b], [], [], "all").sales).toBe(400);
  });
});
