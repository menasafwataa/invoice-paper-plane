import { useEffect, useMemo, useState } from "react";
import type { Product } from "./types";

/**
 * **فهرس بحث محضّر مسبقًا للأصناف** (٢٠ ديسمبر ٢٠٢٦، مينا: شاشة الفاتورة الجديدة بتعرض آلاف الأصناف
 * بـ«متوفر: 0 • سعر: 0» وبتجمّد).
 *
 * قبل كده كل حرف كان بيمشي على كل الأصناف ويعمل `toLowerCase` لكل اسم وكود من الأول، والقايمة
 * بترسم اللي بيطلع. دلوقتي: الفهرس بيتبني مرة واحدة لما الأصناف تتغيّر (اسم + كود، حروف صغيرة)،
 * والبحث بيمشي على الفهرس ويتوقف أول ما يجيب `limit + 1` — عشان نعرف إن فيه أكتر من غير ما نعدّ
 * الكل.
 */
export const PRODUCT_SEARCH_LIMIT = 50;

export interface IndexedProduct {
  id: string;
  /** الاسم + الكود بحروف صغيرة، بيتحسب مرة واحدة. */
  key: string;
  name: string;
  product: Product;
}

const lower = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

export function buildProductIndex(products: Product[]): IndexedProduct[] {
  const out: IndexedProduct[] = [];
  for (const p of products) {
    out.push({ id: p.id, key: `${lower(p.name)} ${lower(p.code)}`, name: lower(p.name), product: p });
  }
  return out;
}

/** نفس قاعدة المطابقة القديمة (اسم/كود، أو نفس الاسم بعد توحيد الحروف) بس على الفهرس. */
export function searchProducts(
  index: IndexedProduct[],
  query: string,
  normalize: (s: string) => string,
  limit: number = PRODUCT_SEARCH_LIMIT,
): { rows: Product[]; more: boolean } {
  const q = lower(query);
  if (!q) return { rows: [], more: false };
  const nq = normalize(q);
  const rows: Product[] = [];
  for (const row of index) {
    if (!(row.key.includes(q) || normalize(row.name).includes(nq))) continue;
    if (rows.length >= limit) return { rows, more: true };
    rows.push(row.product);
  }
  return { rows, more: false };
}

/** البحث بيتأخر ١٥٠ مللي: مفيش فلترة لكل حرف بيدوسه. */
export function useDebouncedValue<T>(value: T, ms = 150): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}

/**
 * **السعر والكمية اللي مش على الجهاز مش صفر** (٢٠ ديسمبر ٢٠٢٦): صفر سعر = بيع بخسارة، وصفر كمية =
 * «مش موجود» وهو موجود. القيمة الغايبة (null/undefined) بتترجع `null` والشاشة بتقول «مش محمّل».
 */
export function priceOrNull(value: unknown): number | null {
  // خانة فاضية مش صفر: `Number("")` بترجّع 0، و0 سعر معناه بيع بخسارة.
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function stockOrNull(value: unknown): number | null {
  return priceOrNull(value);
}

export function useProductIndex(products: Product[]): IndexedProduct[] {
  return useMemo(() => buildProductIndex(products), [products]);
}

/**
 * **رسالة نافذة الأصناف** (٢٥ ديسمبر ٢٠٢٦، vc275): «مفيش صنف بالاسم ده» كانت بتظهر والنافذة فاضية
 * وقبل ما حد يكتب حرف — فتبان كأن البحث رفض صنفًا. الرسالة دي بتتقال **بس** لما يكون في نص مكتوب.
 */
export type ProductsEmptyKind = "no-match" | "no-products";

export function productsEmptyMessage(search: string | null | undefined): { kind: ProductsEmptyKind } {
  return { kind: String(search ?? "").trim() ? "no-match" : "no-products" };
}
