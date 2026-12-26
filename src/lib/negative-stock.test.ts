import { describe, expect, it } from "vitest";
import { isNegativeStock, stockAlertCounts, stockAlertSentence } from "./stock-alert";

const t = (key: string, vars?: Record<string, string | number>) =>
  String(key).replace("{n}", String(vars?.["n"] ?? ""));

/**
 * المخزون السالب: البيع بيعدّي (قرار مينا: البيع الأوفلاين ما يتوقفش)، والصنف بيتعلّم ويظهر.
 * مفيش CHECK على `product_stock` — هيكسر الطابور.
 */
describe("المخزون السالب", () => {
  it("بيتعدّ لوحده وبيظهر في السطر", () => {
    const counts = stockAlertCounts([
      { qty: -3, min_qty: 0, cost_price: 10 },
      { qty: 0, min_qty: 0, cost_price: 10 },
      { qty: 5, min_qty: 2, cost_price: 10 },
    ]);
    expect(counts.negative).toBe(1);
    expect(counts.out).toBe(2); // السالب كمان «خلص»، وده مقصود
    expect(stockAlertSentence(counts, t)).toContain("1 صنف مخزونه سالب");
  });

  it("الشارة على الصنف نفسه", () => {
    expect(isNegativeStock({ qty: -0.5 })).toBe(true);
    expect(isNegativeStock({ qty: 0 })).toBe(false);
    expect(isNegativeStock({})).toBe(false);
  });

  it("صفر سالب مش سالب", () => {
    expect(stockAlertCounts([{ qty: 0, min_qty: 0, cost_price: 10 }]).negative).toBe(0);
  });
});
