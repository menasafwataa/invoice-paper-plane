import { describe, expect, it } from "vitest";
import { buildReport, documentProfit, inRange, type ReportRange } from "./accounting";
import type { Expense, Invoice, InvoiceItem, Payment, Product } from "./types";

/**
 * مجموع كل تقرير = مجموع المستندات اللي بيعرضها.
 *
 * دي القاعدة اللي المندوب بيقف عليها: رقم على شاشة التقارير لازم يتفكّ لنفس المستندات اللي
 * الشاشة بتفتحها لما تدوس على الكارت. الاختبار بيبني مستندات معروفة (بيع، آجل، مرتجع، شراء،
 * مرتجع شراء، سندات، مصروفات) وبيتأكد إن كل رقم في `buildReport` هو مجموع مستنداته هو، وإن
 * إجمالي ربح الأصناف اللي شاشة الأرباح بتحسبه = الربح الإجمالي اللي التقارير بتقوله.
 */

const now = new Date("2026-12-17T09:00:00Z");
const at = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
const MONTH: ReportRange = "month";

const line = (o: Partial<InvoiceItem> & { total: number }): InvoiceItem =>
  ({
    product_id: o.product_id ?? "p1",
    product_name: o.product_name ?? "صنف",
    unit: "علبة",
    qty: o.qty ?? 1,
    price: o.price ?? o.total,
    discount: null,
    unit_factor: 1,
    unit_cost: o.unit_cost ?? 60,
    ...o,
  }) as InvoiceItem;

const invoice = (o: Partial<Invoice> & { id: string; invoice_type: Invoice["invoice_type"]; total: number }): Invoice =>
  ({
    number: null,
    party_id: "c1",
    party_name: "عميل",
    party_phone: null,
    subtotal: o.total,
    discount: 0,
    extra_total: 0,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: at(2),
    invoice_items: [],
    ...o,
  }) as unknown as Invoice;

const payment = (o: Partial<Payment> & { amount: number }): Payment =>
  ({
    id: `pay-${Math.random().toString(36).slice(2, 8)}`,
    party_type: "customer",
    party_id: "c1",
    party_name: "عميل",
    method: "cash",
    notes: null,
    created_at: at(1),
    ...o,
  }) as unknown as Payment;

const expense = (amount: number, days = 1): Expense =>
  ({ id: `e-${amount}-${days}`, title: "مصروف", amount, created_at: at(days) }) as unknown as Expense;

const products: Product[] = [{ id: "p1", name: "صنف", cost_price: 60, qty: 10, unit: "علبة" } as unknown as Product];

// The documents the reports read: everything below is inside the Cairo month of `now`.
const cashSale = invoice({
  id: "s1",
  invoice_type: "cash_sale",
  total: 1000,
  paid_amount: 1000,
  subtotal: 1000,
  created_at: at(1),
  invoice_items: [line({ total: 1000, qty: 10, price: 100 })],
});
const creditSale = invoice({
  id: "s2",
  invoice_type: "credit_sale",
  total: 600,
  paid_amount: 100,
  subtotal: 650,
  discount: 50,
  created_at: at(3),
  invoice_items: [line({ total: 650, qty: 5, price: 130 })],
});
const saleReturn = invoice({
  id: "r1",
  invoice_type: "sale_return",
  total: 200,
  ref_invoice_id: "s1",
  created_at: at(1),
  invoice_items: [line({ total: 200, qty: 2, price: 100 })],
});
const purchase = invoice({ id: "b1", invoice_type: "purchase", total: 4000, created_at: at(4), invoice_items: [] });
const purchaseReturn = invoice({ id: "b2", invoice_type: "purchase_return", total: 500, created_at: at(4), invoice_items: [] });
// Outside the period: none of these may reach any figure.
const lastMonth = invoice({ id: "old", invoice_type: "cash_sale", total: 9999, created_at: at(45), invoice_items: [line({ total: 9999 })] });

const documents = [cashSale, creditSale, saleReturn, purchase, purchaseReturn, lastMonth];
const payments = [
  payment({ amount: 300, party_type: "customer", created_at: at(1) }),
  payment({ amount: 150, party_type: "supplier", created_at: at(1) }),
  // A refund the other way: it takes money back out of the same side.
  payment({ amount: 50, party_type: "customer", direction: "out", created_at: at(1) }),
  payment({ amount: 700, party_type: "customer", created_at: at(40) }),
];
const expenses = [expense(120, 2), expense(80, 3), expense(5000, 40)];

const r = buildReport(documents, expenses, products, MONTH, now, payments, null, []);

describe("التقارير: كل مجموع هو مجموع مستنداته", () => {
  it("بيع = مجموع فواتير البيع في الفترة، والمرتجع لوحده", () => {
    expect(r.sales).toBe(1000 + 600);
    expect(r.returns).toBe(200);
    expect(r.sales - r.returns).toBe(1400);
    expect(r.count).toBe(2);
  });

  it("المشتريات صافي مرتجع الشراء", () => {
    expect(r.purchases).toBe(4000 - 500);
  });

  it("السندات: قبض العملاء صافي المرتجع، ومدفوعات الموردين لوحدها", () => {
    /**
     * **سند الصرف ليه خانته** (٢٧ ديسمبر ٢٠٢٦، `accounting.ts:1255`): «سند صرف العميل فلوس خرجت،
     * مش تحصيل بالسالب» — التحصيلات بقت سندات `in` بس، والفلوس الخارجة في `customerPaid`،
     * **والمجموع (تحصيلات − صرف) ما اتغيّرش**. الحارس القديم كان بيطلب ٢٥٠ في التحصيلات.
     */
    expect(r.collections).toBe(300);
    expect(r.customerPaid).toBe(50);
    expect(r.collections - r.customerPaid).toBe(250);
    expect(r.supplierPaid).toBe(150);
  });

  it("المصروفات مجموع مصروفات الفترة بس", () => {
    expect(r.expenses).toBe(200);
  });

  it("الربح الإجمالي = مجموع ربح كل مستند بالحرف", () => {
    const sum = documents
      .filter((i) => inRange(i.created_at, MONTH, now, null))
      .filter((i) => ["cash_sale", "credit_sale", "sale_return"].includes(i.invoice_type))
      .reduce((s, i) => s + documentProfit(i, i.ref_invoice_id ? documents.find((x) => x.id === i.ref_invoice_id) : undefined).total, 0);
    expect(r.grossProfit).toBeCloseTo(sum, 6);
    // ١٠ × (١٠٠−٦٠) + (٦٥٠ − ٥×٦٠ − ٥٠) − ٢ × (١٠٠−٦٠)
    expect(r.grossProfit).toBeCloseTo(400 + 300 - 80, 6);
    expect(r.netProfit).toBeCloseTo(r.grossProfit - r.expenses, 6);
  });

  it("قبل الخصم − خصم البنود − خصم الفاتورة + الإضافات = البيع", () => {
    // The identity every card on the sales report rests on. It holds for documents whose lines
    // are well formed (line total = qty × price less the line's own discount).
    expect(r.grossSales - r.lineDiscounts - r.discounts + r.extras).toBeCloseTo(r.sales, 6);
  });

  it("مستند بره الفترة ما بيدخلش أي رقم", () => {
    expect(r.sales).toBeLessThan(9999);
    expect(r.expenses).toBe(200);
    // نفس القاعدة: ٣٠٠ داخل − ٥٠ خارج = ٢٥٠، والاتنين مش من الفترة القديمة (٧٠٠ بره الفترة).
    expect(r.collections - r.customerPaid).toBe(250);
  });
});

describe("شاشة الأرباح: إجمالي الأصناف = الربح الإجمالي في التقارير", () => {
  it("الرقمين متساويين على نفس المستندات", () => {
    // The profits screen adds up `documentProfit(...).lines[].profit` per item; the reports screen
    // adds up `documentProfit(...).total` per document. Same documents, same window, so the two
    // screens may never show two different totals for one period.
    let byItem = 0;
    for (const inv of documents) {
      if (!inRange(inv.created_at, MONTH, now, null)) continue;
      if (!["cash_sale", "credit_sale", "sale_return"].includes(inv.invoice_type)) continue;
      const orig = inv.ref_invoice_id ? documents.find((x) => x.id === inv.ref_invoice_id) : undefined;
      for (const l of documentProfit(inv, orig).lines) byItem += l.profit;
    }
    expect(byItem).toBeCloseTo(r.grossProfit, 6);
  });
});
