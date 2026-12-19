import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **رسالة الاستيراد ما تكدبش** (١٩ ديسمبر ٢٠٢٦): بعد «استورد ٢ صف» كانت بتقول «هيتنفذ على السيرفر
 * لوحده **أول ما الشبكة ترجع**» والشبكة شغالة. الطابور بيبعت في الخلفية على طول لو فيه نت، فالرسالة
 * لازم تقول الحالة الحقيقية.
 */
const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/import-sheet.tsx"), "utf8");

describe("نص الاستيراد", () => {
  it("بيقول «بيبعته في الخلفية دلوقتي» لما يكون فيه نت", () => {
    expect(src).toContain("الطابور بيبعته للسيرفر في الخلفية دلوقتي");
  });

  it("«أول ما الشبكة ترجع» بقت للحالة الأوفلاين بس", () => {
    const i = src.indexOf("الطابور بيبعته للسيرفر في الخلفية دلوقتي");
    const j = src.indexOf("أول ما الشبكة ترجع", i);
    expect(j).toBeGreaterThan(i);
    expect(src.slice(Math.max(0, i - 200), i)).toContain("online");
  });
});
