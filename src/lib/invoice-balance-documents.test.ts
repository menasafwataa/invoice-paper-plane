import { describe, expect, it } from "vitest";
import { invoiceBalance } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **الرصيد بيتحسب من المستندات** (٣١ ديسمبر ٢٠٢٦، قرار الوالد قبل ميمو `invoiceBalance`).
 *
 * الدالة نقية: نفس المستندات ⇒ نفس الرقم، وتغيير مستند ⇒ رقم متغيّر. الاختبار ده بيقيس الدالة
 * نفسها، مش الشاشة — الشاشة بعد كده مجرد غلاف رقيق حولها، واللي ممكن يغلط فيه هو قائمة
 * الاعتماديات، ودي بيتحرس عليها بـ`exhaustive-deps` مش بالذاكرة.
 */
const customer = (id: string, total: number, paid: number, created_at: string): Invoice =>
  ({
    id,
    number: id,
    invoice_type: "credit_sale",
    party_id: "c1",
    party_name: "عميل",
    total,
    paid_amount: paid,
    created_at,
  }) as unknown as Invoice;

const voucher = (id: string, amount: number, created_at: string): Payment =>
  ({
    id,
    party_type: "customer",
    party_id: "c1",
    party_name: "عميل",
    amount,
    direction: "in",
    created_at,
  }) as unknown as Payment;

describe("invoiceBalance من المستندات", () => {
  it("نفس المستندات ⇒ نفس الرقم", () => {
    const invoices = [customer("i1", 1000, 0, "2026-12-01T10:00:00Z"), customer("i2", 500, 0, "2026-12-02T10:00:00Z")];
    const payments = [voucher("p1", 400, "2026-12-03T10:00:00Z")];
    const first = invoiceBalance(invoices[0]!, 0, invoices, payments, "customer");
    const second = invoiceBalance(invoices[0]!, 0, invoices, payments, "customer");
    expect(second.current).toBe(first.current);
    expect(second.remaining).toBe(first.remaining);
    expect(second.previous).toBe(first.previous);
  });

  it("مستند الفاتورة نفسه اتغيّر ⇒ الرقم بيتغيّر", () => {
    const before = [customer("i1", 1000, 0, "2026-12-01T10:00:00Z")];
    const after = [customer("i1", 1200, 0, "2026-12-01T10:00:00Z")];
    const a = invoiceBalance(before[0]!, 0, before, [], "customer");
    const b = invoiceBalance(after[0]!, 0, after, [], "customer");
    expect(b.current - a.current).toBe(200);
    expect(b.remaining - a.remaining).toBe(200);
  });

  it("مستند أحدث من الفاتورة ما بيغيّرش رصيدها بعدها", () => {
    // «الرصيد بعد الفاتورة» بيتحسب عند تاريخها؛ فاتورة اتكتبت بعدها ما بتنتميش للرقم ده.
    const before = [customer("i1", 1000, 0, "2026-12-01T10:00:00Z")];
    const after = [customer("i1", 1000, 0, "2026-12-01T10:00:00Z"), customer("i2", 500, 0, "2026-12-02T10:00:00Z")];
    const a = invoiceBalance(before[0]!, 0, before, [], "customer");
    const b = invoiceBalance(after[0]!, 0, after, [], "customer");
    expect(b.current).toBe(a.current);
  });

  it("سند جديد على الحساب بيغيّر الرصيد، والفاتورة نفسها ما بتتغيّرش", () => {
    const invoices = [customer("i1", 1000, 0, "2026-12-01T10:00:00Z"), customer("i2", 500, 0, "2026-12-02T10:00:00Z")];
    const none: Payment[] = [];
    const paid = [voucher("p1", 400, "2026-12-03T10:00:00Z")];
    const a = invoiceBalance(invoices[0]!, 0, invoices, none, "customer");
    const b = invoiceBalance(invoices[0]!, 0, invoices, paid, "customer");
    expect(b.current).toBe(a.current - 400);
    // «الباقي من الفاتورة» بياخد نصيب السند غير المربوط كمان.
    expect(b.remaining).toBeLessThanOrEqual(a.remaining);
  });

  it("الافتتاحي بيدخل في الرصيد زي ما هو، مش مضروب ولا متنسّي", () => {
    const invoices = [customer("i1", 1000, 0, "2026-12-01T10:00:00Z")];
    const zero = invoiceBalance(invoices[0]!, 0, invoices, [], "customer");
    const withOpening = invoiceBalance(invoices[0]!, 250, invoices, [], "customer");
    expect(withOpening.current - zero.current).toBe(250);
  });
});
