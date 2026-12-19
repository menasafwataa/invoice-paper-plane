import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formatStockQty, type Product } from "./types";

/**
 * كمية الصنف في شاشة المخزون بالوحدة اللي كل الشاشات بتعرض بيها (١٩ ديسمبر ٢٠٢٦).
 *
 * شاشة الأصناف والمخازن بتقول «٣ كرتونة و ١٠ قطعة»، وشاشة المخزون كانت بتقول «٤٦ قطعة» لنفس الصنف:
 * رقمين لصنف واحد على شاشتين.
 */
const product = (qty: number) =>
  ({ id: "p1", name: "استربس", qty, unit: "قطعة", unit2_name: "كرتونة", unit2_factor: 12, cost_price: 10 }) as unknown as Product;

describe("صف المخزون", () => {
  it("٤٦ قطعة = ٣ كرتونة و ١٠ قطعة", () => {
    expect(formatStockQty(product(46))).toBe("3 كرتونة و 10 قطعة");
  });

  it("الشاشة بتستخدم نفس الفورمات", () => {
    const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/inventory.tsx"), "utf8");
    expect(screen).toMatch(/stockUnknown \? "—" : formatStockQty\(p\)/);
  });
});
