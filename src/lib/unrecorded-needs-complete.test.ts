import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";
import { stockAlert } from "./types";

/**
 * **«رصيده مش متسجل» مش معناها «بنوده لسه ما نزلتش»** (٢٧ ديسمبر ٢٠٢٦، الوالد).
 *
 * الشرط القديم: `qty_recorded = everRecorded.has(id)` — أي صنف مش في بند محمّل كان يطلع «عمره ما
 * اتسجل». الجديد: `false` بس لما قايمة الفواتير على الجهاز تبقى **كاملة**؛ ولو لسه بتنزل يبقى
 * `undefined` ⇒ «خلص» العادية.
 */
const p = (o: Record<string, unknown>) => ({ id: "x", name: "صنف", qty: 0, min_qty: 0, cost_price: 50, ...o }) as never;

describe("شرط «مش متسجل»", () => {
  it("qty_recorded: false ⇒ «مش متسجل»", () => {
    expect(stockAlert(p({ qty_recorded: false }))).toBe("unrecorded");
  });

  it("undefined (الفواتير لسه بتنزل) ⇒ «خلص» مش «مش متسجل»", () => {
    expect(stockAlert(p({ qty_recorded: undefined }))).toBe("out");
  });

  it("true ⇒ «خلص»", () => {
    expect(stockAlert(p({ qty_recorded: true }))).toBe("out");
  });

  it("الشرط في الكود مربوط باكتمال الفواتير", () => {
    const src = stripComments(readFileSync(resolve(process.cwd(), "src/lib/pending.ts"), "utf8"));
    expect(src).toContain("const invoicesKnown = !useNotLoaded(\"invoices\");");
    expect(src).toContain("? true : invoicesKnown ? false : undefined");
  });
});
