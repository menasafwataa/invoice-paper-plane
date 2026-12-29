import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * **التحويل بين المخازن بيقيس على نفس رقم شاشة المخزون** (٢٩ ديسمبر ٢٠٢٦، مراجع المخزون).
 *
 * `warehouses.tsx` كان بياخد «المتاح» من `useQuery(productsQuery())` — الصف المخزّن وحده — والمخزون
 * والأصناف بيقروا `useProductsWithPending()` (المخزّن + الشغل اللي على الجهاز: جرد اتوافق عليه ولسه
 * ما اترفعش، فواتير/مرتجعات في الطابور). فبعد جرد على الجهاز، نافذة التحويل تقول رقمًا غير اللي على
 * الشاشة: تقبل تحويل أكبر من الموجود، أو ترفض تحويلًا صحيحًا.
 *
 * حارس على المصدر: الشاشة تستخدم نفس الهوك، ومفيش رجوع لـ`productsQuery()` في حساب المتاح.
 */
const src = readFileSync("src/routes/_authenticated/warehouses.tsx", "utf8");

describe("المتاح في التحويل", () => {
  it("بيجي من useProductsWithPending (نفس مصدر شاشة المخزون)", () => {
    expect(src).toContain("useProductsWithPending");
    expect(src).toMatch(/const products = useProductsWithPending\(\)/);
  });

  it("مفيش قراءة خام لـproductsQuery في حساب المتاح", () => {
    expect(src).not.toContain("useQuery(productsQuery())");
  });
});
