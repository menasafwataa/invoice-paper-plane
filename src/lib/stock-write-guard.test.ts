import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * حارس: ممنوع أي كتابة صامتة على `products.qty`.
 *
 * الرصيد بيتغيّر بحركة مسجّلة بس (فاتورة · جرد · رصيد افتتاحي لصنف جديد). قبل كده، خانة «الكمية» في
 * شاشة الأصناف كانت بتكتب الرصيد من غير أي سطر في السجل، فمينا شاف «رصيد افتتاحي ٧» ومش عارف منين
 * (١٧ ديسمبر ٢٠٢٦).
 */
const src = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const body = (text: string, from: string, to: string) => text.slice(text.indexOf(from), text.indexOf(to));

describe("مسار كتابة الرصيد", () => {
  it("upsertProduct بيشيل qty من التعديل، والصنف الجديد بس بياخد الكمية", () => {
    const data = src("src/lib/data.ts");
    const fn = body(data, "export async function upsertProduct", "export async function recordOpeningStock");
    expect(fn).toContain("const { qty, ...rest }");
    expect(fn).toContain(".update(rest)");
    expect(fn).not.toContain(".update(payload)");
  });

  it("الطابور بيسجّل حركة افتتاحية لصنف جديد، ومفيش سطر «manual» بيقول كمية اتغيّرت", () => {
    const q = src("src/lib/write-queue.ts");
    const fn = body(q, 'case "product": {', "case \"product_stop\"");
    expect(fn).toContain('kind: "opening"');
    expect(fn).not.toContain('kind: "manual"');
  });

  it("خانة الكمية في شاشة الصنف مقروءة عند التعديل", () => {
    const p = src("src/routes/_authenticated/products.tsx");
    expect(p).toContain('key === "qty" && editing');
    expect(p).toContain("readOnly");
  });
});
