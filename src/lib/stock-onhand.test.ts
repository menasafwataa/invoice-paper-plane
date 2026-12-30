import { describe, expect, it } from "vitest";
import { applySavedStockAfterCounts, documentStockMap, invoiceDeltas, savedStockDeltas } from "./stock-onhand";
import type { Invoice, Product } from "./types";

/**
 * **الرصيد من المستندات** (٢٣ ديسمبر ٢٠٢٦).
 *
 * **الاسم اتغيّر** (٣٠ ديسمبر ٢٠٢٦): `applySavedStock` بقت `applySavedStockAfterCounts` بعد ما الجرد
 * دخل الحساب (أوقات العدّ بتقصّ الحركات اللي قبله). التستات هنا بتقيس **من غير جرد** — `new Map()`
 * فاضية — فالحساب هو نفسه: المخزّن + حركة المستندات.
 *
 * على الجهاز `products.qty` ما بيتغيّرش بعد الفاتورة، فالصنف بيفضل رصيده القديم (أو صفر) مهما
 * اشترى أو باع. الحساب هنا هو اللي بيخلي `/products` و«حركة الصنف» والتقارير يقولوا نفس الرقم.
 */
const product = (id: string, qty: number): Product => ({ id, name: id, qty, unit: "قطعة" }) as unknown as Product;

const doc = (id: string, type: string, lines: Array<[string, number, number?]>): Invoice =>
  ({
    id,
    number: id,
    invoice_type: type,
    total: 0,
    paid_amount: 0,
    created_at: "2026-12-23T08:00:00.000Z",
    invoice_items: lines.map(([product_id, qty, factor]) => ({
      product_id,
      qty,
      unit_factor: factor ?? 1,
      price: 10,
      total: qty * 10,
    })),
  }) as unknown as Invoice;

const qtyOf = (rows: Product[], id: string) => Number(rows.find((p) => p.id === id)?.qty);

describe("رصيد المخزون = المخزّن + حركة المستندات", () => {
  it("السلسلة اللي طلبها مينا: افتتاحي ١٠ → بيع ٢ = ٨ · آجل ١ = ٧ · مرتجع ١ = ٨ · شراء ١٠ = ١٨", () => {
    const products = [product("p1", 10)];
    const docs = [
      doc("s1", "cash_sale", [["p1", 2]]),
      doc("s2", "credit_sale", [["p1", 1]]),
      doc("r1", "sale_return", [["p1", 1]]),
      doc("b1", "purchase", [["p1", 10]]),
    ];
    expect(qtyOf(applySavedStockAfterCounts(products, [docs[0]!], new Map()), "p1")).toBe(8);
    expect(qtyOf(applySavedStockAfterCounts(products, docs.slice(0, 2), new Map()), "p1")).toBe(7);
    expect(qtyOf(applySavedStockAfterCounts(products, docs.slice(0, 3), new Map()), "p1")).toBe(8);
    expect(qtyOf(applySavedStockAfterCounts(products, docs, new Map()), "p1")).toBe(18);
  });

  it("صنف من غير رصيد افتتاحي: شراء ١٠ يخليه ١٠، مش صفر", () => {
    const products = [product("p2", 0)];
    const rows = applySavedStockAfterCounts(products, [doc("b2", "purchase", [["p2", 10, 1]])], new Map());
    expect(qtyOf(rows, "p2")).toBe(10);
  });

  it("الوحدة بمعاملها: ٢ كرتونة × ١٢ = ٢٤ بالوحدة الأساسية", () => {
    const rows = applySavedStockAfterCounts([product("p3", 0)], [doc("b3", "purchase", [["p3", 2, 12]])], new Map());
    expect(qtyOf(rows, "p3")).toBe(24);
  });

  it("اللي لسه في الطابور ما بيتحسبش هنا (applyPendingStock بتحسبه) — مفيش حساب مرتين", () => {
    const products = [product("p1", 10)];
    const queued = doc("L-1", "cash_sale", [["p1", 2]]);
    const rows = applySavedStockAfterCounts(products, [queued], new Map(), new Set(["L-1"]));
    expect(qtyOf(rows, "p1")).toBe(10);
  });

  it("مرتجع الشراء بينقص، ومرتجع البيع بيزوّد", () => {
    expect([...invoiceDeltas(doc("x", "purchase_return", [["p1", 3]])).values()]).toEqual([-3]);
    expect([...invoiceDeltas(doc("y", "sale_return", [["p1", 3]])).values()]).toEqual([3]);
  });

  it("الصنف اللي مالهوش حركة بيفضل رصيده زي ما هو، والمنتجات الأصلية ما بتتغيّرش", () => {
    const products = [product("p1", 5), product("p9", 7)];
    const rows = applySavedStockAfterCounts(products, [doc("s1", "cash_sale", [["p1", 2]])], new Map());
    expect(qtyOf(rows, "p9")).toBe(7);
    expect(qtyOf(products, "p1")).toBe(5);
    expect(savedStockDeltas([doc("s1", "cash_sale", [["p1", 2]])]).get("p1")).toBe(-2);
  });
});

describe("documentStockMap — مصدر واحد لكل الشاشات", () => {
  it("نفس المستند مرتين (طابور + محفوظ) بيتحسب مرة واحدة", () => {
    const sale = doc("s1", "cash_sale", [["p1", 2]]);
    const map = documentStockMap([{ id: "p1", qty: 10 }], [sale, { ...sale }]);
    expect(map.get("p1")).toBe(8);
  });

  it("الافتتاحي المخزّن + كل المستندات: ١٠ − ٢ − ١ + ١ + ١٠ = ١٨", () => {
    const docs = [
      doc("s1", "cash_sale", [["p1", 2]]),
      doc("s2", "credit_sale", [["p1", 1]]),
      doc("r1", "sale_return", [["p1", 1]]),
      doc("b1", "purchase", [["p1", 10]]),
    ];
    expect(documentStockMap([{ id: "p1", qty: 10 }], docs).get("p1")).toBe(18);
  });

  it("صنف مالهوش مستندات بيفضل على رقمه المخزّن", () => {
    expect(documentStockMap([{ id: "p9", qty: 7 }], [doc("s1", "cash_sale", [["p1", 2]])]).get("p9")).toBe(7);
  });
});
