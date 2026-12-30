import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * «أصناف منخفضة» والقايمة مش نازلة على الجهاز (١٩ ديسمبر ٢٠٢٦).
 *
 * البلاطة كانت بتعدّ قايمة فاضية وتقول «٠»، والتنبيه ما بيظهرش — رقم غلط مكان «مش معروف».
 */
const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/inventory.tsx"), "utf8");

describe("بلاطة الأصناف المنخفضة", () => {
  it("بتقول «—» لما الأصناف أو أرصدة الفروع مش على الجهاز", () => {
    // العدد بقى من عدّاد المخزون الجاهز (`stockCounts.attention`) بدل حساب `low.length` في الرندر،
    // و«مش معروف» بقى بيشمل العدّاد نفسه مش جاهز (`!stockCounts`). الشرط زي ما هو: مجهول ⇒ «—».
    expect(screen).toMatch(/value=\{productsMissing \|\| stockUnknown \|\| !stockCounts \? "—" : String\(stockCounts\.attention\)\}/);
  });

  it("ما بتحمرّش على رقم مش معروف", () => {
    expect(screen).toMatch(/danger=\{!productsMissing && !stockUnknown && !!stockCounts && stockCounts\.attention > 0\}/);
  });

  it("شريط «بتشوف المنخفض بس» ما بيعدّش قايمة مش نازلة", () => {
    expect(screen).toMatch(/\{!productsMissing && !stockUnknown && \(/);
  });
});
