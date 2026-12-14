import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * «الاجمالي» من غير همزة غلط إملائي في وش العميل، زي ما هو غلط على الورق.
 *
 * المسح بيدوّر على الكلمات اللي اتأكدنا منها (همزة قطع ناقصة على الألف في أول الكلمة).
 * الكلام العامي («مفيش»، «سيبها فاضي») مالوش همزة قطع ومش داخل المسح.
 *
 * `sheet/table.ts` مستثنى بقصد: الـregex هناك بيقابل عناوين جاية من ملفات Excel برّه،
 * فلازم يقبل الشكلين — الصح والغلط — عشان الاستيراد ميقعش.
 */
const WRONG: Array<[string, string]> = [
  ["الاجمالي", "الإجمالي"],
  ["اجمالي", "إجمالي"],
  ["الغاء", "إلغاء"],
];

const ALLOWED = new Set(["src/lib/sheet/table.ts"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|json)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

describe("همزة القطع في النصوص اللي بيقراها العميل", () => {
  it("مفيش «الاجمالي» ولا «اجمالي» ولا «الغاء» في أي نص", () => {
    const bad: string[] = [];
    for (const file of walk("src")) {
      if (ALLOWED.has(file)) continue;
      const text = readFileSync(file, "utf8");
      for (const [wrong, right] of WRONG) {
        if (text.includes(wrong)) bad.push(`${file}: «${wrong}» لازم تبقى «${right}»`);
      }
    }
    expect(bad).toEqual([]);
  });
});
