import { describe, expect, it } from "vitest";
import { settleReps, settlementRows, type SettlementInput } from "./rep-settlement";

/**
 * **كل كارت في الشاشة: مجموع اللي مكتوب فيه = الإجمالي المعروض** (٢٧ ديسمبر ٢٠٢٦، المراجع).
 *
 * المعادلة في `rep-settlement.ts` بتطرح ستة حدود: `custodyOpen + cashSales + collected − returned −
 * spent − supplierPaid`. كارت المندوب كان ناقصه `returned` (اتصلح في 241b86e2)، وكشف التسوية كان
 * ناقصه `supplierPaid` — فالقارئ يجمع اللي قدامه ويطلع رقم مختلف عن «الفرق» المطبوع.
 */
const money = (n: number) => String(n);
const labels = {
  custody: "custody",
  collected: "collected",
  spent: "spent",
  supplier: "supplier",
  returned: "returned",
  difference: "difference",
  on: "on",
  for: "for",
  even: "even",
};

const input = {
  memberIds: ["m1"],
  advances: [
    { member_id: "m1", kind: "give", amount: 2350, created_at: "2026-12-20T10:00:00Z" },
    { member_id: "m1", kind: "settle", amount: 150, created_at: "2026-12-20T15:00:00Z" },
  ],
  invoices: [
    { id: "i1", created_by: "m1", invoice_type: "cash_sale", total: 500, paid_amount: 500, created_at: "2026-12-20T11:00:00Z" },
    { id: "r1", created_by: "m1", invoice_type: "sale_return", total: 100, paid_amount: 0, refund_cash: 100, refund_kind: "cash", created_at: "2026-12-20T12:00:00Z" },
  ],
  payments: [{ created_by: "m1", party_type: "customer", direction: "in", amount: 150, created_at: "2026-12-20T13:00:00Z" }],
  expenses: [{ created_by: "m1", amount: 130, created_at: "2026-12-20T14:00:00Z" }],
} as unknown as SettlementInput;

describe("كشف التسوية: السطور بتجمع على الفرق", () => {
  it("كل حد في المعادلة له سطر، والمجموع = الفرق", () => {
    const [row] = settleReps(input);
    const sheet = settlementRows(row!, labels, money);
    const get = (name: string) => Number(sheet.find((r) => r[0] === name)![1]);
    const sum = get("custody") + get("collected") - get("spent") - get("supplier") - get("returned");
    expect(sum).toBe(Number(String(row!.difference).replace("-", "")) * (row!.difference < 0 ? -1 : 1));
    // الحالة الحقيقية: ٢٣٥٠ + ٦٥٠ − ١٣٠ − ٠ − ٢٥٠ = ٢٦٢٠
    expect(sum).toBe(2620);
    expect(row!.difference).toBe(2620);
  });

  it("مدفوعات الموردين بتظهر بسطرها لما تكون فيه", () => {
    const withSupplier = settleReps({
      ...(input as object),
      invoices: [
        ...(input as unknown as { invoices: unknown[] }).invoices,
        { id: "p1", created_by: "m1", invoice_type: "purchase", total: 100, paid_amount: 100, created_at: "2026-12-20T16:00:00Z" },
      ],
    } as unknown as SettlementInput)[0]!;
    const sheet = settlementRows(withSupplier, labels, money);
    expect(Number(sheet.find((r) => r[0] === "supplier")![1])).toBe(100);
    const sum =
      Number(sheet.find((r) => r[0] === "custody")![1]) +
      Number(sheet.find((r) => r[0] === "collected")![1]) -
      Number(sheet.find((r) => r[0] === "spent")![1]) -
      Number(sheet.find((r) => r[0] === "supplier")![1]) -
      Number(sheet.find((r) => r[0] === "returned")![1]);
    expect(sum).toBe(withSupplier.difference);
  });
});
