import { describe, expect, it } from "vitest";
import { buildPlan, type PlanContext } from "./plan";
import type { NormalizedImport } from "./model";

/**
 * شاشة مراجعة الاستيراد هي آخر شاشة بيبص عليها المندوب قبل ما يدخل بيانات سنتين في البرنامج.
 * كانت بتجمع فواتير الموردين مع فواتير البيع تحت اسم «إجمالي المبيعات»، فملف مبيعاته ١٤٠٠
 * ومشترياته ٨٠٠ كان يقولّه مبيعاته ٢٢٠٠ — رقم أكبر من حقيقته باللي اشتراه.
 *
 * والفلوس: «تحصيلات» كانت بتعد السندات بس، وكانت قاعدة جنب المبيعات كأنها كل اللي اتحصّل.
 * دلوقتي كل رقم باسمه: مبيعات / مشتريات / مدفوع مع الفواتير / سندات قبض.
 */
const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2025, 11, 10);

const ctx = (): PlanContext => ({ companyId: "co-1", userId: "u-1", existing: { products: new Map(), parties: new Map() } });

function file(): NormalizedImport {
  return {
    formatLabel: "test",
    items: [{ ref: "i1", name: "صنف 1" }],
    parties: [
      // عميل: 400-400 + 1000-300 - 200 (سند قبض) = 500
      { ref: "m1", name: "عميل أ", kind: "customer", balance: 500 },
      // مورد: 800-500 = 300
      { ref: "s1", name: "مورد أ", kind: "supplier", balance: 300 },
    ],
    invoices: [
      { ref: "b1", kind: "cash", partyRef: "m1", partyName: "عميل أ", dateMs: T0, subtotal: 400, discount: 0, paid: 400, notes: null },
      { ref: "b2", kind: "credit", partyRef: "m1", partyName: "عميل أ", dateMs: T0 + DAY, subtotal: 1000, discount: 0, paid: 300, notes: null },
      { ref: "b3", kind: "credit", partyRef: "s1", partyName: "مورد أ", dateMs: T0 + DAY, subtotal: 800, discount: 0, paid: 500, notes: null },
    ],
    vouchers: [{ ref: "v1", partyRef: "m1", partyName: "عميل أ", dateMs: T0 + 2 * DAY, amount: 200, notes: null }],
    lines: [{ ref: "l1", invoiceRef: "b1", itemName: "صنف 1", qty: 4, price: 100, total: 400 }],
    skipped: [],
    warnings: [],
  };
}

describe("أرقام شاشة مراجعة الاستيراد بتقول اللي هي بتقيسه", () => {
  const plan = buildPlan(file(), ctx());

  it("المبيعات فواتير البيع بس — من غير المشتريات", () => {
    expect(plan.stats.salesTotal).toBe(1400);
    expect(plan.stats.salesTotal).not.toBe(2200);
  });

  it("المشتريات في رقم لوحدها", () => {
    expect(plan.stats.purchasesTotal).toBe(800);
  });

  it("المدفوع مع الفواتير والسندات رقمين مختلفين، كل واحد باسمه", () => {
    // المدفوع على الفواتير نفسها: ٤٠٠ + ٣٠٠ بيع + ٥٠٠ شراء = ١٢٠٠ — نفس `sum(paid_amount)` في القاعدة.
    // الرقم القديم (٧٠٠) كان بيستثني فاتورة المورد، فالشاشة كانت تقول ١٢٨٠ والقاعدة ٢٢٨٠.
    expect(plan.stats.paidWithInvoices).toBe(1200);
    expect(plan.stats.paidWithInvoices).toBe(plan.invoices.reduce((n, i) => n + i.paid_amount, 0));
    expect(plan.stats.collectedTotal).toBe(200);
  });

  it("المطابقة لسه شغالة: المحسوب = رصيد البرنامج القديم", () => {
    const rows = plan.recon.map((r) => [r.name, r.expected, r.computed, r.ok]);
    expect(rows).toEqual([
      ["عميل أ", 500, 500, true],
      ["مورد أ", 300, 300, true],
    ]);
  });
});
