import { describe, expect, it } from "vitest";
import { devicePartyBalances } from "./party-balances";
import type { Invoice, Payment, Party } from "./types";

/**
 * **رصيد الطرف: المستند الواحد حركة واحدة** (٢٧ ديسمبر ٢٠٢٦).
 *
 * خريطة أرصدة الشاشات بتتبني في `pending.ts` من `deviceBase` → `devicePartyBalances`
 * (`party-balances.ts:63`)، واللي بيمرّ على `uniqueInvoicesByIdentity`. التست ده بيثبت الحالة
 * المركّبة بالحرف: صف السيرفر + نفس المستند بمعرّف مختلف ونفس الرقم ⇒ **مرة واحدة**، والحالة
 * النضيفة (بلا مكرّر) ما بتتحركش.
 */
const customer = (id: string, opening = 0) =>
  ({ id, name: `عميل ${id}`, kind: "customer", opening_balance: opening } as unknown as Party);
const supplier = (id: string, opening = 0) =>
  ({ id, name: `مورد ${id}`, kind: "supplier", opening_balance: opening } as unknown as Party);

const inv = (o: Record<string, unknown>) =>
  ({
    id: "x", company_id: "co", party_id: "c1", party_name: "عميل", discount: 0,
    paid_amount: 0, created_at: "2026-12-10T10:00:00Z", invoice_items: [], ...o,
  }) as unknown as Invoice;
const pay = (o: Record<string, unknown>) =>
  ({
    id: "p", party_type: "customer", party_id: "c1", amount: 0, direction: null,
    created_at: "2026-12-10T12:00:00Z", ...o,
  }) as unknown as Payment;

const customers = ["c1", "c2", "c3", "c4", "c5", "c6"].map((id, i) => customer(id, i === 0 ? 500 : 0));
const suppliers = ["s1", "s2", "s3"].map((id, i) => supplier(id, i === 0 ? 300 : 0));

const clean: Invoice[] = [
  inv({ id: "a1", number: "7001", invoice_type: "credit_sale", party_id: "c1", total: 1000 }),
  inv({ id: "a2", number: "7002", invoice_type: "credit_sale", party_id: "c2", total: 400 }),
  inv({ id: "a3", number: "7003", invoice_type: "cash_sale", party_id: "c3", total: 250 }),
  inv({ id: "r1", number: "7004", invoice_type: "sale_return", party_id: "c1", total: 100 }),
  inv({ id: "p1", number: "7005", invoice_type: "purchase", party_id: "s1", total: 900 }),
  inv({ id: "p2", number: "7006", invoice_type: "purchase_return", party_id: "s1", total: 50 }),
  inv({ id: "p3", number: "7007", invoice_type: "purchase", party_id: "s2", total: 200 }),
];
const payments: Payment[] = [
  pay({ id: "v1", party_id: "c1", amount: 300 }),
  pay({ id: "v2", party_id: "s1", party_type: "supplier", direction: "out", amount: 400 }),
];

const mapOf = (invoices: Invoice[]) =>
  Object.fromEntries(devicePartyBalances({ customers, suppliers, invoices, payments } as never));

describe("أرصدة الأطراف: مستند واحد حركة واحدة", () => {
  it("الحالة النضيفة: ٦ عملاء + ٣ موردين بأرقامها المتوقعة", () => {
    const m = mapOf(clean);
    expect(m["customer:c1"]).toBe(500 + 1000 - 100 - 300); // افتتاحي + آجل − مرتجع − سند
    expect(m["customer:c2"]).toBe(400);
    expect(m["customer:c3"]).toBe(0); // بيع نقدي = مدفوع بالكامل، مفيش أثر على الرصيد
    expect(m["customer:c4"]).toBe(0);
    expect(m["supplier:s1"]).toBe(300 + 900 - 50 - 400);
    expect(m["supplier:s2"]).toBe(200);
    expect(m["supplier:s3"]).toBe(0);
  });

  it("نسخة السيرفر + نسخة الجهاز لنفس الرقم ⇒ الرصيد ما بيتغيّرش", () => {
    const twin = inv({ id: "a1-local", number: "7001", invoice_type: "credit_sale", party_id: "c1", total: 1000 });
    expect(mapOf([...clean, twin])).toEqual(mapOf(clean));
  });

  it("صف الطابور بنفس الرقم ومعرّف مختلف ⇒ مرة واحدة", () => {
    const queued = inv({ id: "a2-local", number: "7002", invoice_type: "credit_sale", party_id: "c2", total: 400 });
    expect(mapOf([...clean, queued])).toEqual(mapOf(clean));
  });

  it("مستندين حقيقيين بنفس الرقم لنوعين مختلفين ⇒ الاتنين بيتحسبوا", () => {
    const buy = inv({ id: "p9", number: "7002", invoice_type: "purchase", party_id: "s3", total: 700 });
    const m = mapOf([...clean, buy]);
    expect(m["supplier:s3"]).toBe(700);
    expect(m["customer:c2"]).toBe(400);
  });
});
