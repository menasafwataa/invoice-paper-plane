import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * أرصدة المخازن مش على الجهاز (١٩ ديسمبر ٢٠٢٦).
 *
 * شاشة التحويل كانت بتقارن الكمية بـ`stock` الفاضي، فالمتاح يطلع صفر وترفض تحويل سليم برسالة
 * «المتاح ٠». الرقم اللي مش معروف لازم يتقال «—» مش صفر.
 */
const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/warehouses.tsx"), "utf8");

describe("التحويل وأرصدة المخازن مش نازلة", () => {
  it("بيوقف قبل المقارنة ويقول إن الأرصدة مش على الجهاز", () => {
    expect(screen).toMatch(/if \(stockMissing\) return void toast\.error\(t\("أرصدة المخازن لسه ما نزلتش/);
  });

  it("المتاح بيتعرض «—» مش صفر", () => {
    expect(screen).toMatch(/stockMissing \? "—" : formatStockQty/);
  });

  it("زرار التحويل مقفول لحد ما الأرصدة تنزل", () => {
    expect(screen).toMatch(/onClick=\{doTransfer\} disabled=\{busy \|\| stockMissing\}/);
  });
});
