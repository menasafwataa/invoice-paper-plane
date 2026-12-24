import { describe, expect, it } from "vitest";
import { statementInvoicesFor } from "./statement-docs";
import { statementRows } from "./accounting";
import type { Invoice } from "./types";

/**
 * كشف الحساب بيتحسب من مستندات الجهاز، من غير صفوف السيرفر الخاصة بالطرف.
 *
 * كان `partyInvoicesQuery`/`partyPaymentsQuery` بيتستنوا بـsuspense، فالشاشة تقف على السيرفر.
 * الاختبار بيثبت إن نفس الرقم بيطلع وصفوف الطرف مش موجودة خالص.
 */
const invoice = (id: string, total: number, party = "c1"): Invoice =>
  ({ id, party_id: party, invoice_type: "cash_sale", total, paid_amount: 0, created_at: "2026-12-21T10:00:00Z" }) as unknown as Invoice;

const companyRows = [invoice("i1", 500), invoice("i2", 700), invoice("other", 900, "c2")];

describe("كشف الحساب من الجهاز", () => {
  it("صفوف الشركة على الجهاز كفاية لما صفوف الطرف ما وصلتش", () => {
    const rows = statementInvoicesFor(undefined, companyRows, "c1");
    expect(rows.map((r) => r.id).sort()).toEqual(["i1", "i2"]);
  });

  it("نفس الرصيد بالحرف مع صفوف السيرفر وبدونها", () => {
    const withServer = statementRows("c1", 0, statementInvoicesFor([invoice("i1", 500), invoice("i2", 700)], companyRows, "c1"), [], "customer", []);
    const deviceOnly = statementRows("c1", 0, statementInvoicesFor(undefined, companyRows, "c1"), [], "customer", []);
    expect(deviceOnly.at(-1)?.balance).toBe(withServer.at(-1)?.balance);
    /**
     * **البيع النقدي مدفوع، فالكشف ما يعدّهوش دين** (٢٤ ديسمبر ٢٠٢٦، تدقيق الفلوس): الفاتورتين
     * نقدي بـ`paid_amount = 0` (زي المستورد)، و`partyBalance` بيعدّهم مدفوعين — فالكشف كان بيقول
     * ١٢٠٠ والحساب بيقول صفر. الرقمين بقوا واحد، والاتنين صفر.
     */
    expect(deviceOnly.at(-1)?.balance).toBe(0);
  });
});
