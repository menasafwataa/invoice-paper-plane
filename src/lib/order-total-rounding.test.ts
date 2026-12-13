import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { formatMoney, round2 } from "./format";

/**
 * الطلبيات مش مستند فلوس، بس رقمها بيظهر على الشاشة وبيتجمّع. القاعدة اللي الفاتورة ماشية عليها
 * (كل سطر بيتقرّب لقرشين قبل الجمع) لازم تمشي على الطلبية كمان، وإلا مجموع اللي بيتعرض غير مجموع
 * اللي بيتحسب.
 */
const read = (p: string) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), "utf8");

/** كل سطر بيحسب إجمالي بند لازم يعدّي على round2. */
const rawLineTotals = (src: string) =>
  src
    .split("\n")
    .filter((line) => /\btotal:/.test(line) && line.includes("*"))
    .filter((line) => !/total:\s*round2\(/.test(line));

describe("إجمالي بند الطلبية", () => {
  it("كل حساب لإجمالي البند في شاشات الطلبيات بيتقرّب بـround2", () => {
    expect(rawLineTotals(read("../routes/_authenticated/orders.tsx"))).toEqual([]);
    expect(rawLineTotals(read("../routes/_authenticated/new-order.tsx"))).toEqual([]);
  });

  it("سعر بكسر القرش: المجموع المعروض = مجموع السطور المقرّبة", () => {
    // ١٫١٥ كيلو × ٢٫٠٥ = ٢٫٣٥٧٥ — الشاشة بتعرض السطر ٢٫٣٦. تلاتة زي دول: من غير تقريب بيتجمعوا
    // ٧٫٠٧٢٥ وبيتعرضوا ٧٫٠٧، ومجموع اللي العميل شافه (٢٫٣٦ × ٣) هو ٧٫٠٨. فرق قرش.
    const raw = 1.15 * 2.05;
    expect(formatMoney(raw)).toBe("2.36");
    expect(formatMoney(raw * 3)).toBe("7.07");
    expect(formatMoney(round2(raw) * 3)).toBe("7.08");
  });
});
