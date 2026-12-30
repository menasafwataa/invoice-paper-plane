import { describe, expect, it } from "vitest";
import { invoiceBalance, statementRows } from "./accounting";

/**
 * **الورق = الكشف** (٣٠ ديسمبر ٢٠٢٦): السطر الجديد «رصيد الحساب الحالي» على الفاتورة بيتحسب من
 * `closing`، والكشف بيحسب من `statementRows`. سند مربوط بفاتورة و`party_id` بتاعه فاضي كان بيدخل
 * الكشف ويقع من الورق ⇒ ورقة فيها ١٠٠٠ وآخر سطر كشف ٧٥٠ على نفس الحساب.
 */

const inv = (o: Record<string, unknown> = {}) =>
  ({
    id: "i1",
    number: "S-1",
    invoice_type: "credit_sale",
    party_id: "c1",
    party_type: "customer",
    total: 1000,
    paid_amount: 0,
    subtotal: 1000,
    discount: 0,
    created_at: "2026-12-01T10:00:00.000Z",
    ...o,
  }) as never;

const voucher = (o: Record<string, unknown> = {}) =>
  ({
    id: "v1",
    number: "S-9",
    party_type: "customer",
    party_id: "c1",
    amount: 250,
    direction: "in",
    invoice_id: null,
    created_at: "2026-12-02T10:00:00.000Z",
    ...o,
  }) as never;

const paper = (invoices: never[], payments: never[]) => {
  const bal = invoiceBalance(invoices[0] as never, 0, invoices, payments, "customer") as unknown as {
    closing?: number;
    current: number;
    remaining: number;
  };
  const rows = statementRows("c1", 0, invoices, payments, "customer", []);
  return { closing: bal.closing, current: bal.current, remaining: bal.remaining, last: rows.length ? rows[rows.length - 1]!.balance : 0 };
};

describe("ورق الفاتورة = كشف الحساب", () => {
  it("سند بـparty_id موجود ⇒ رصيد الحساب ٧٥٠ = الكشف", () => {
    const p = paper([inv()], [voucher()]);
    expect(p.closing).toBe(750);
    expect(p.last).toBe(750);
    expect(p.closing).toBe(p.last);
  });

  it("سند مربوط بفاتورة وparty_id فاضي ⇒ رصيد الحساب ٧٥٠ = الكشف", () => {
    const p = paper([inv()], [voucher({ party_id: null, invoice_id: "i1" })]);
    expect(p.closing).toBe(750);
    expect(p.last).toBe(750);
    expect(p.closing).toBe(p.last);
    // والباقي على الورق نفس الرقم: مافيش رقمين اسمهم «رصيد» على نفس الورقة.
    expect(p.remaining).toBe(750);
  });

  it("سند طرف تاني في نفس القايمة ⇒ ما بيغيّرش رقم الحساب (١٠٠٠)", () => {
    const p = paper([inv()], [voucher({ id: "v2", party_id: "c2" })]);
    expect(p.closing).toBe(1000);
    expect(p.last).toBe(1000);
  });

  it("فاتورة بلا طرف: الرصيد = أثرها، مافيش كشف", () => {
    const p = paper([inv({ party_id: null })], []);
    expect(p.closing).toBe(1000);
  });
});
