import { describe, expect, it } from "vitest";
import { buildPlan, reconPassed, type PlanContext } from "./plan";
import type { NormalizedImport } from "./model";

const T0 = Date.UTC(2026, 0, 5);
const ctx = (): PlanContext => ({
  companyId: "co-1",
  userId: "u-1",
  existing: { products: new Map(), parties: new Map() },
});

/** فاتورة نقدي ٢٠٠ مدفوعها ١٢٠٠ — العميل له ١٠٠٠ في الملف القديم. */
function fixture(): NormalizedImport {
  return {
    formatLabel: "test",
    items: [{ ref: "i1", name: "سكر" }],
    parties: [{ ref: "m1", name: "محمود المزالوة", kind: "customer", balance: -1000 }],
    invoices: [
      { ref: "b1", kind: "cash", partyRef: "m1", partyName: "محمود المزالوة", dateMs: T0, subtotal: 200, discount: 0, paid: 1200, notes: null },
    ],
    lines: [{ ref: "l1", invoiceRef: "b1", itemName: "سكر", qty: 1, price: 200, total: 200 }],
    vouchers: [],
    skipped: [],
    warnings: [],
  };
}

describe("الزيادة المدفوعة جوه فاتورة نقدي", () => {
  it("المدفوع على الفاتورة = إجماليها، والزيادة سند، والمطابقة متطابقة", () => {
    const plan = buildPlan(fixture(), ctx());
    expect(plan.invoices[0]!.paid_amount).toBe(200);
    const over = plan.payments.find((p) => Number(p.amount) === 1000);
    expect(over).toBeTruthy();
    expect(plan.recon.every((r) => r.ok)).toBe(true);
    expect(reconPassed(plan)).toBe(true);
  });
});
