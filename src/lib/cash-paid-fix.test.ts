import { describe, expect, it } from "vitest";
import { cashPaidFixPlan, cashPaidFixTotals, affectedCashInvoices } from "./cash-paid-fix";
import type { Invoice, Party } from "./types";

/** عيب #١ من مراجعة المدفوعات (٢٢ ديسمبر ٢٠٢٦): نقدي بـ`paid_amount = 0` بيتحسب مستحق كامل. */

const inv = (id: string, type: string, total: number, paid: number, party = "c1"): Invoice =>
  ({ id, invoice_type: type, total, paid_amount: paid, party_id: party, created_at: "2026-12-20T10:00:00Z" }) as unknown as Invoice;
const party = (id: string, name: string): Party => ({ id, name }) as Party;

describe("فاتورة نقدي بـ paid_amount = 0", () => {
  it("بتتكشف، والفرق بيبان في المقارنة", () => {
    const invoices = [inv("i1", "cash_sale", 500, 0)];
    expect(affectedCashInvoices(invoices)).toHaveLength(1);
    const rows = cashPaidFixPlan(invoices, [party("c1", "زكريا")]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ partyName: "زكريا", before: 500, after: 0, delta: -500, invoices: 1 });
  });

  it("النقدي المدفوع كامل مش متأثر", () => {
    expect(affectedCashInvoices([inv("i2", "cash_sale", 500, 500)])).toHaveLength(0);
    expect(cashPaidFixPlan([inv("i2", "cash_sale", 500, 500)], [party("c1", "زكريا")])).toHaveLength(0);
  });

  it("الآجل ما بيتلمسش: مدفوع صفر فيه معناه مستحق فعلًا", () => {
    const invoices = [inv("i3", "credit_sale", 500, 0)];
    expect(affectedCashInvoices(invoices)).toHaveLength(0);
    expect(cashPaidFixPlan(invoices, [party("c1", "زكريا")])).toHaveLength(0);
  });

  it("الملخّص: عدد العملاء والفواتير وإجمالي الفرق وأكبر فرق", () => {
    const invoices = [inv("i1", "cash_sale", 500, 0, "c1"), inv("i4", "cash_sale", 200, 0, "c2"), inv("i5", "credit_sale", 100, 0, "c1")];
    const totals = cashPaidFixTotals(cashPaidFixPlan(invoices, [party("c1", "أ"), party("c2", "ب")]));
    expect(totals.parties).toBe(2);
    expect(totals.invoices).toBe(2);
    expect(totals.total).toBe(-700);
    expect(totals.biggest).toBe(500);
  });
});
