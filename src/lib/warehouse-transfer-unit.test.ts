import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { baseToTyped, typedToBase } from "./stocktake";

/**
 * تحويل بين المخازن بالوحدة اللي بيكتب بيها (١٩ ديسمبر ٢٠٢٦).
 *
 * التحويل بيتسجّل في القاعدة بالوحدة الأساسية، والخانة كانت بتسأل «الكمية» من غير ما تقول وحدة:
 * صنف الكرتونة ١٢، اللي بيكتب ٣ وهو قاصد ٣ كراتين، كان بينقل ٣ قطع بدل ٣٦.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("كمية التحويل بالوحدة", () => {
  it("٣ كراتين معاملها ١٢ = ٣٦ وحدة أساسية", () => {
    expect(typedToBase(3, "second", 12)).toBe(36);
  });

  it("٣ قطع = ٣ وحدات أساسية (الغلط القديم)", () => {
    expect(typedToBase(3, "base", 12)).toBe(3);
  });

  it("المتاح ٣٦ وحدة بيتعرض ٣ كراتين لما يختار الكرتونة", () => {
    expect(baseToTyped(36, "second", 12)).toBe(3);
  });

  it("شاشة المخازن بتحوّل المكتوب قبل الحفظ وبتقول الوحدة والمتاح", () => {
    const screen = read("src/routes/_authenticated/warehouses.tsx");
    expect(screen).toMatch(/typedToBase\(trQty, trUnit/);
    expect(screen).toMatch(/args: \{ from: trFrom, to: trTo, productId: trProduct, qty: v \}/);
    expect(screen).toMatch(/المتاح في المخزن المصدر/);
    expect(screen).toMatch(/formatStockQty\(\{ \.\.\.transferProduct, qty: v \}\)/);
  });

  it("سطر التحويل في السجل بيتعرض بالوحدة الأساسية مع وحدة تانية", () => {
    const screen = read("src/routes/_authenticated/warehouses.tsx");
    expect(screen).toMatch(/formatStockQty\(\{ \.\.\.row, qty: Number\(tr\.qty\) \}\)/);
    const move = read("src/routes/_authenticated/product-movement.tsx");
    expect(move).toMatch(/formatStockQty\(\{ \.\.\.selected, qty: Number\(row\.move\.transferQty/);
  });
});
