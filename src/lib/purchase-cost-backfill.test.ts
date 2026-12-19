import { describe, expect, it, vi } from "vitest";
import { productsWithoutCost, purchaseCostsFromLines, runPurchaseCostBackfill } from "./purchase-cost-backfill";
import type { Product } from "./types";

/**
 * إرجاع سعر الشراء على كروت الأصناف من فواتير الشراء المستوردة — مرة واحدة، على الجهاز.
 *
 * مينا (١٦ ديسمبر): أصناف كتير جاية من البرنامج القديم «بدون سعر شراء»، مع إن أسعار الشراء الحقيقية
 * موجودة في فواتير الموردين اللي اتنقلت مع الاستيراد. القاعدة: صفر يعني «مفيش سعر» مش «سعر صفر»،
 * وآخر فاتورة شراء هي اللي تكسب، وما بيتكتبش على صنف عنده سعر بالفعل.
 */

const product = (id: string, cost: number) =>
  ({ id, name: id, code: null, unit: "قطعة", cost_price: cost, sale_price: 0, qty: 0, min_qty: 0, created_at: "" }) as Product;

const line = (product_id: string | null, price: number, created_at: string, unit_factor = 1) => ({ product_id, price, unit_factor, created_at });

describe("آخر سعر شراء لكل صنف", () => {
  it("الأحدث بالتاريخ هو اللي يكسب", () => {
    const costs = purchaseCostsFromLines([
      line("p1", 110, "2026-12-01T09:00:00Z"),
      line("p1", 130, "2026-12-10T09:00:00Z"),
      line("p1", 120, "2026-12-05T09:00:00Z"),
    ]);
    expect(costs.get("p1")).toBe(130);
  });

  it("بند بالكرتونة: السعر ÷ معامل الوحدة", () => {
    expect(purchaseCostsFromLines([line("p1", 300, "2026-12-10T09:00:00Z", 12)]).get("p1")).toBe(25);
  });

  it("خصم السطر جزء من التكلفة: ٦٠٠ بخصم ١٠٪ على كرتونة ١٢ = ٤٥ مش ٥٠", () => {
    const costs = purchaseCostsFromLines([{ product_id: "p1", price: 600, unit_factor: 12, discount: 10, created_at: "2026-12-10T09:00:00Z" }]);
    expect(costs.get("p1")).toBe(45);
  });

  it("خصم على بند بالقطعة: ١٠٠ بخصم ١٢٫٥٪ = ٨٧٫٥", () => {
    const costs = purchaseCostsFromLines([{ product_id: "p1", price: 100, unit_factor: 1, discount: 12.5, created_at: "2026-12-10T09:00:00Z" }]);
    expect(costs.get("p1")).toBe(87.5);
  });

  it("بند بسعر صفر مش سعر", () => {
    expect(purchaseCostsFromLines([line("p1", 0, "2026-12-10T09:00:00Z")]).has("p1")).toBe(false);
  });

  it("بند من غير صنف ما بيتحسبش", () => {
    expect(purchaseCostsFromLines([line(null, 50, "2026-12-10T09:00:00Z")]).size).toBe(0);
  });
});

describe("الأصناف اللي محتاجة سعر", () => {
  it("صفر محتاج سعر، واللي عنده سعر ما بيتلمسش", () => {
    const need = productsWithoutCost([product("a", 0), product("b", 90)]);
    expect(need.map((p) => p.id)).toEqual(["a"]);
  });
});

describe("الإصلاح لمرة واحدة", () => {
  const run = (over: Partial<Parameters<typeof runPurchaseCostBackfill>[0]> = {}) => {
    const saved: Array<[string, number]> = [];
    const markDone = vi.fn();
    const loadLines = vi.fn(async () => [line("a", 70, "2026-12-10T09:00:00Z"), line("b", 999, "2026-12-10T09:00:00Z")]);
    const deps = {
      products: [product("a", 0), product("b", 90), product("c", 0)],
      loadLines,
      saveCost: async (id: string, cost: number) => {
        saved.push([id, cost]);
      },
      alreadyDone: () => false,
      markDone,
      ...over,
    };
    return { deps, saved, markDone, loadLines };
  };

  it("بيحط السعر على اللي محتاج بس، وبيعلّم نفسه إنه خلص", async () => {
    const { deps, saved, markDone } = run();
    const result = await runPurchaseCostBackfill(deps);
    // b عنده سعر ٩٠ → ما بيتلمسش. a اتظبط من فاتورة الشراء. c مفيش له فاتورة.
    expect(saved).toEqual([["a", 70]]);
    expect(result.fixed).toBe(1);
    expect(result.missing).toBe(1);
    expect(markDone).toHaveBeenCalled();
  });

  it("مفيش أصناف محتاجة → مفيش أي قراءة ولا كتابة، وبيعلّم نفسه", async () => {
    const { deps, saved, markDone, loadLines } = run({ products: [product("b", 90)] });
    const result = await runPurchaseCostBackfill(deps);
    expect(loadLines).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
    expect(result.fixed).toBe(0);
    expect(markDone).toHaveBeenCalled();
  });

  it("لو خلص قبل كده ما بيقراش ولا بيكتب", async () => {
    const { deps, saved, loadLines } = run({ alreadyDone: () => true });
    const result = await runPurchaseCostBackfill(deps);
    expect(loadLines).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
    expect(result.status).toBe("done");
  });

  it("لو القراءة فشلت (أوفلاين) ما بيعلّمش نفسه ويكمّل بعدين", async () => {
    const { deps, saved, markDone } = run({ loadLines: async () => null });
    const result = await runPurchaseCostBackfill(deps);
    expect(saved).toEqual([]);
    expect(result.status).toBe("pending");
    expect(markDone).not.toHaveBeenCalled();
  });

  it("لو الكتابة فشلت ما بيعلّمش نفسه", async () => {
    const { deps, markDone } = run({
      saveCost: async () => {
        throw new Error("no connection");
      },
    });
    const result = await runPurchaseCostBackfill(deps);
    expect(result.status).toBe("pending");
    expect(result.fixed).toBe(0);
    expect(markDone).not.toHaveBeenCalled();
  });
});
