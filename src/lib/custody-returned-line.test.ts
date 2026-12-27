import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { settleReps, type SettlementInput } from "./rep-settlement";

/**
 * **الفرق ١٠٠ في العهدة** (٢٧ ديسمبر ٢٠٢٦، الوالد): الإجمالي ٢٦٧٠ · المكوّنات ٢٣٥٠ + ٥٠٠ − ١٣٠ − ١٠٠
 * + ١٥٠ = ٢٧٧٠. البند اللي بيتشال من الإجمالي ومش في التفاصيل هو **مرتجع الكاش** (`returned`):
 * `difference` في `rep-settlement.ts` بيطرحه، وكارت المندوب في `custody.tsx` ما كانش بيعرضه.
 */
const base: SettlementInput = {
  memberIds: ["m1"],
  advances: [{ member_id: "m1", kind: "give", amount: 2350, created_at: "2026-12-20T10:00:00Z" }],
  invoices: [
    { id: "i1", created_by: "m1", invoice_type: "cash_sale", total: 500, paid_amount: 500, created_at: "2026-12-20T11:00:00Z" },
    { id: "r1", created_by: "m1", invoice_type: "sale_return", total: 100, paid_amount: 0, refund_cash: 100, refund_kind: "cash", created_at: "2026-12-20T12:00:00Z" },
  ],
  payments: [{ created_by: "m1", party_type: "customer", direction: "in", amount: 150, created_at: "2026-12-20T13:00:00Z" }],
  expenses: [{ created_by: "m1", amount: 130, created_at: "2026-12-20T14:00:00Z" }],
} as unknown as SettlementInput;

describe("العهدة: مرتجع الكاش بيتخصم فبيتعرض", () => {
  it("الفرق = المكوّنات المعروضة − مرتجع الكاش", () => {
    const [row] = settleReps(base);
    expect(row!.returned).toBe(100);
    const shown = row!.custodyOpen + row!.cashSales + row!.collected - row!.spent - row!.supplierPaid;
    expect(shown).toBe(2870);
    expect(row!.difference).toBe(2770);
    // الفرق بين اللي بيتجمع من الكارت والرقم اللي فوق = المرتجع بالظبط.
    expect(shown - row!.difference).toBe(row!.returned);
  });

  it("الكارت بيعرض سطر مرتجع الكاش", () => {
    const src = readFileSync("src/routes/_authenticated/custody.tsx", "utf8");
    expect(src.includes('t("مرتجع كاش")')).toBe(true);
    expect(src.includes("returned: row.returned")).toBe(true);
  });
});
