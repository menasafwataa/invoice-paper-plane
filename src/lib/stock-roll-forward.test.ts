import { describe, expect, it } from "vitest";
import { markRollForwardDone, rollForwardDone, rollForwardPlan, rollForwardTotal } from "./stock-roll-forward";

/**
 * **ترحيل الرصيد: الرقم اللي على الشاشة هو اللي بيتخزن** (٢٩ ديسمبر ٢٠٢٦).
 *
 * الخطة بتتحسب بـ`applySavedStockAfterCounts` نفسها — الدالة اللي الشاشة بتقرا منها — فمستحيل
 * الرقم المخزّن بعد الترحيل يختلف عن الرقم اللي مينا شايفه.
 */
const sale = (id: string, productId: string, qty: number, at: string) => ({
  id,
  invoice_type: "cash_sale",
  created_at: at,
  stock_applied: false,
  invoice_items: [{ product_id: productId, qty, unit_factor: 1, price: 10, total: 10 * qty }],
});

describe("خطة ترحيل الرصيد", () => {
  const products = [
    { id: "p1", qty: 0 },
    { id: "p2", qty: 10 },
    { id: "p3", qty: 5 },
  ] as never;

  it("بتاخد الأصناف اللي رقمها على الشاشة مختلف عن المخزّن بس", () => {
    const documents = [
      sale("i1", "p1", 2, "2026-12-25T10:00:00.000Z"), // بيع ٢ من غير جرد: ٠ ← ‎-٢
      sale("i2", "p2", 3, "2026-12-25T11:00:00.000Z"), // جرد ٢٠ ديسمبر، بعده بيع ٣: ١٠ ← ٧
    ] as never;
    const countTimes = new Map<string, number>([["p2", Date.parse("2026-12-20T00:00:00.000Z")]]);
    const plan = rollForwardPlan(products, documents, countTimes);
    expect(plan).toEqual([
      { productId: "p1", before: 0, after: -2 },
      { productId: "p2", before: 10, after: 7 },
    ]);
    expect(rollForwardTotal(plan)).toBe(-5);
  });

  it("صنف مالوش أي حركة ما بيدخلش الخطة، والخطة الفاضية مجموعها صفر", () => {
    expect(rollForwardPlan(products, [] as never, new Map())).toEqual([]);
    expect(rollForwardTotal([])).toBe(0);
  });

  it("العلامة: ما بتتقفلش قبل ما الأرقام تتكتب", () => {
    const store = new Map<string, string>();
    (globalThis as unknown as { localStorage: Storage }).localStorage = {
      get length() {
        return store.size;
      },
      key: (i: number) => [...store.keys()][i] ?? null,
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    } as Storage;
    expect(rollForwardDone("u1")).toBe(false);
    expect(markRollForwardDone("u1", 1)).toBe(true);
    expect(rollForwardDone("u1")).toBe(true);
    expect(rollForwardDone("u2")).toBe(false);
  });
});
