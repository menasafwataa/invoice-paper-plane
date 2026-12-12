import { describe, expect, it } from "vitest";
import { agingBuckets, buildReport, owedFromAgingRows, owedOnDevice, owedTotal } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * «آجل مستحق» في التقارير و«إجمالي المستحق» في التحصيلات سؤال واحد، فلازم رقم واحد.
 *
 * الكارت كان بياخد creditOut من buildReport: آجل الفترة من غير رصيد افتتاحي ومن غير مرتجعات،
 * فبيطلع ٧٠٠، والشاشة اللي بيفتحها بتقول ٩٠٠. الاختبار ده بيثبّت الرقمين على نفس البيانات: القديم
 * (٧٠٠) والصح (٩٠٠) اللي الشاشتين لازم يقولوه.
 */

const AT = "2026-12-12T09:00:00.000Z";

const inv = (over: Partial<Invoice>): Invoice =>
  ({
    id: "x",
    company_id: "co",
    user_id: "u",
    created_by: "u",
    created_at: AT,
    branch_id: null,
    stock_applied: true,
    number: "1",
    invoice_type: "credit_sale",
    party_type: "customer",
    party_id: "cust-a",
    party_name: "عميل أ",
    total: 0,
    paid_amount: 0,
    discount: 0,
    extra_charges: [],
    extra_total: 0,
    ...over,
  }) as unknown as Invoice;

const invoices: Invoice[] = [
  inv({ id: "A1", invoice_type: "credit_sale", total: 1000, paid_amount: 300 }),
  inv({ id: "A2", invoice_type: "cash_sale", total: 500, paid_amount: 500 }),
  // مرتجع كاش: ٢٠٠ رجعت للعميل، والدفعة السالبة اللي الداتابيز بتسجلها بتلغي أثره على المديونية.
  inv({ id: "A3", invoice_type: "sale_return", total: 200, refund_kind: "cash", refund_cash: 200, ref_invoice_id: "A2" } as Partial<Invoice>),
  // إشعار دائن: بينقّص اللي عليه.
  inv({ id: "A4", invoice_type: "sale_return", total: 100, refund_kind: "account", ref_invoice_id: "A1" } as Partial<Invoice>),
];

const payments: Payment[] = [
  { id: "P0", company_id: "co", created_by: "u", created_at: AT, party_type: "customer", party_id: "cust-a", party_name: "عميل أ", amount: -200, method: "cash", direction: "in", notes: "إرجاع كاش مرتجع A3" } as unknown as Payment,
  { id: "P1", company_id: "co", created_by: "u", created_at: AT, party_type: "customer", party_id: "cust-a", party_name: "عميل أ", amount: 200, method: "cash", direction: "in", notes: "سند قبض" } as unknown as Payment,
];

describe("رقم «آجل مستحق» هو رقم التحصيلات", () => {
  it("الرقم القديم (creditOut) كان ٧٠٠ — الفرق هو الرصيد الافتتاحي والمرتجع", () => {
    const r = buildReport(invoices, [], [], "all", new Date(AT), payments, null, []);
    expect(r.creditOut).toBe(700);
  });

  it("على الجهاز: ٩٠٠ — الافتتاحي ٥٠٠ + آجل ٧٠٠ − إشعار ١٠٠ − سند ٢٠٠", () => {
    expect(owedOnDevice([{ id: "cust-a", opening_balance: 500 }], invoices, payments, "customer")).toBe(900);
  });

  it("من صفوف أعمار الديون (اللي شاشة التحصيلات بتعرضها): نفس الـ٩٠٠", () => {
    const aging = agingBuckets("cust-a", 500, invoices, payments, "customer", new Date(AT));
    expect(aging.owed).toBe(900);
    expect(owedFromAgingRows([{ party_type: "customer", owed: aging.owed }], "customer")).toBe(900);
  });

  it("الكارت والشاشة بيقولوا نفس الرقم، ومش رقم تالت", () => {
    const onDevice = owedOnDevice([{ id: "cust-a", opening_balance: 500 }], invoices, payments, "customer");
    const fromServer = owedFromAgingRows([{ party_type: "customer", owed: 900 }], "customer");
    expect(onDevice).toBe(fromServer);
    expect(onDevice).not.toBe(700);
  });

  it("طرف مالوش صف في إجابة السيرفر: الحساب على الجهاز لكل الأطراف (زي التحصيلات)", () => {
    const parties = [{ id: "cust-a", opening_balance: 500 }, { id: "cust-new", opening_balance: 0 }];
    const rows = [{ party_type: "customer", party_id: "cust-a", owed: 900 }];
    const device = owedTotal({ parties, rows, invoices, payments, partyType: "customer", serverAvailable: true });
    expect(device).toBe(900);
  });

  it("الدالة مش موجودة على القاعدة: نفس الرقم من الجهاز", () => {
    const parties = [{ id: "cust-a", opening_balance: 500 }];
    const device = owedTotal({ parties, rows: [], invoices, payments, partyType: "customer", serverAvailable: false });
    expect(device).toBe(900);
  });

  it("الدالة موجودة وبتغطي كل الأطراف: الرقم من صفوف السيرفر زي ما هو", () => {
    const parties = [{ id: "cust-a", opening_balance: 500 }];
    const rows = [{ party_type: "customer", party_id: "cust-a", owed: 900 }];
    expect(owedTotal({ parties, rows, invoices, payments, partyType: "customer", serverAvailable: true })).toBe(900);
  });

  it("أرصدة دائنة (سالب) مابتتطرحش من مجموع اللي عليهم", () => {
    expect(owedFromAgingRows([{ party_type: "customer", owed: 300 }, { party_type: "customer", owed: -50 }], "customer")).toBe(300);
    expect(owedFromAgingRows([{ party_type: "supplier", owed: 300 }], "customer")).toBe(0);
  });
});
