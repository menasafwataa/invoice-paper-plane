import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildProductIndex, searchProducts, PRODUCT_SEARCH_LIMIT, priceOrNull } from "./product-search";
import { nameKey } from "./name-match";
import type { Product } from "./types";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس بحث الأصناف في شاشة الفاتورة (٢٠ ديسمبر ٢٠٢٦، مينا): «القايمة بتنزل بأصناف كتير جدًا كلها
 * متوفر: 0 قطعة • سعر: 0» و«البرنامج بيتجمّد ويقفل».
 */

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

const product = (i: number, over: Partial<Product> = {}) =>
  ({ id: `p${i}`, name: `صنف ${i} وج`, code: `C${i}`, sale_price: 10 + i, qty: i, unit: "قطعة", ...over }) as unknown as Product;

describe("فهرس البحث", () => {
  it("بيرجّع ٥٠ كحد أقصى وبقول إن فيه أكتر", () => {
    const index = buildProductIndex(Array.from({ length: 5000 }, (_, i) => product(i)));
    const out = searchProducts(index, "وج", nameKey);
    expect(out.rows.length).toBe(PRODUCT_SEARCH_LIMIT);
    expect(out.more).toBe(true);
  });

  it("مطابقة الاسم أو الكود، وحروف صغيرة", () => {
    const index = buildProductIndex([product(1, { name: "كرتونة", code: "KRT-9" })]);
    expect(searchProducts(index, "كرتونة", nameKey).rows).toHaveLength(1);
    expect(searchProducts(index, "krt", nameKey).rows).toHaveLength(1);
    expect(searchProducts(index, "xyz", nameKey).rows).toHaveLength(0);
    expect(searchProducts(index, "", nameKey).rows).toHaveLength(0);
  });

  it("قليل النتايج: more = false", () => {
    const index = buildProductIndex(Array.from({ length: 3 }, (_, i) => product(i)));
    const out = searchProducts(index, "صنف", nameKey);
    expect(out.rows).toHaveLength(3);
    expect(out.more).toBe(false);
  });

  it("السعر الغايب مش صفر", () => {
    expect(priceOrNull(null)).toBeNull();
    expect(priceOrNull(undefined)).toBeNull();
    expect(priceOrNull("")).toBeNull();
    expect(priceOrNull(0)).toBe(0);
    expect(priceOrNull("12.5")).toBe(12.5);
  });
});

describe("شاشة الفاتورة", () => {
  it("بتحسب من فهرس + debounce، ومفيش فلترة لكل الأصناف في كل حرف", () => {
    const src = read("src/routes/_authenticated/new-invoice.tsx");
    expect(src).toContain("useProductIndex(products)");
    expect(src).toContain("useDebouncedValue(productSearch, 150)");
    expect(src).toContain("searchProducts(productIndex, searchTerm, nameKey)");
    expect(src).toContain("في نتايج أكتر — كمّل كتابة");
    // مفيش `products.filter(...)` للبحث القديم.
    expect(stripComments(src)).not.toContain("`${p.name} ${p.code ?? \"\"}`.toLowerCase().includes(ps)");
  });

  it("الأصناف في الوضع المحلي بتتقرا من الجهاز (مفيش قراءة سيرفر)", () => {
    const src = read("src/lib/data.ts");
    const at = src.indexOf("export const productsQuery");
    const body = src.slice(at, at + 2500);
    expect(body).toContain("if (uid && isLocalOnly())");
    expect(body).toContain('readOfflineEntry<Product[]>("products", uid)');
    // والشرط قبل أي قراءة على السيرفر.
    expect(body.indexOf("isLocalOnly()")).toBeLessThan(body.indexOf("PRODUCT_DOWNLOAD_COLS"));
  });
});
