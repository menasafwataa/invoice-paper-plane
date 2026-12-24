import { describe, expect, it } from "vitest";
import { movementWindow } from "./accounting";
import { applySavedStockAfterCounts, documentStockMap } from "./stock-onhand";
import type { Invoice, Product } from "./types";

/**
 * **الرصيد الافتتاحي رقم يدخله المندوب، ثابت، وما يتغيّرش ولا يتولّد من الحركات** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الشاشات كانت بتحسب الرصيد = المخزّن + حركة المستندات، والمخزّن ما بيتغيّرش عند الحفظ
 * (`APPLY_STOCK_ON_SAVE`)، فحركة الصنف كانت **تخترع** الافتتاحي بالعكس (`opening = closing − net`)
 * عشان تطابق رقم الشاشة: ٢٢ ثم ١٢ ثم ١٤ لنفس الصنف. الاختبار ده بيثبّت السلسلة الصح:
 * ٢٠ ← بيع ٢ = ١٨ ← شراء ١٠ = ٢٨ ← مرتجع ١ = ٢٩، والافتتاحي **٢٠** في كل خطوة.
 */
const product = (qty: number) =>
  ({ id: "p1", name: "صنف", qty, unit: "قطعة", cost_price: 10, sale_price: 15, created_at: "2026-12-24T08:00:00.000Z" }) as unknown as Product;
const doc = (id: string, type: string, qty: number): Invoice =>
  ({
    id, number: id, invoice_type: type, party_id: null, total: 0, paid_amount: 0,
    created_at: "2026-12-24T09:00:00.000Z",
    invoice_items: [{ product_id: "p1", qty, unit_factor: 1, price: 15, total: qty * 15 }],
  }) as unknown as Invoice;

const OP = 20;
const sale = doc("s1", "cash_sale", 2);
const purchase = doc("b1", "purchase", 10);
const saleReturn = doc("r1", "sale_return", 1);

const qtyAfter = (docs: Invoice[]) =>
  applySavedStockAfterCounts([product(OP)], docs, new Map(), new Set())[0]!.qty;

describe("الرصيد الافتتاحي ثابت والحساب بينزل منه", () => {
  it("السلسلة: ٢٠ ← بيع ٢ = ١٨ ← شراء ١٠ = ٢٨ ← مرتجع ١ = ٢٩", () => {
    expect(qtyAfter([sale])).toBe(18);
    expect(qtyAfter([sale, purchase])).toBe(28);
    expect(qtyAfter([sale, purchase, saleReturn])).toBe(29);
  });

  it("الكمية المخزّنة في الصنف ما بتتغيّرش بالحساب (٢٠ بالحرف)", () => {
    qtyAfter([sale, purchase, saleReturn]);
    expect(product(OP).qty).toBe(20);
  });

  it("حركة الصنف ما تخترعش افتتاحي: مع بيع ٢ ورصيد ١٨ الافتتاحي ٢٠ مش ٢٢", () => {
    const moves = [
      { date: sale.created_at, inQty: 0, outQty: 2, unitFactor: 1 },
    ];
    const win = movementWindow(moves as never, 18, null);
    expect(win.opening).toBe(20);
  });

  it("ونفس الحاجة مع شراء ١٠ بعد البيع: الافتتاحي ٢٠ مش ١٢", () => {
    const moves = [
      { date: sale.created_at, inQty: 0, outQty: 2, unitFactor: 1 },
      { date: purchase.created_at, inQty: 10, outQty: 0, unitFactor: 1 },
    ];
    const win = movementWindow(moves as never, 28, null);
    expect(win.opening).toBe(20);
  });

  it("الحركة والقايمة بيدّوا نفس الرقم على نفس المستندات", () => {
    const docs = [sale, purchase, saleReturn];
    expect(documentStockMap([product(OP)], docs).get("p1")).toBe(qtyAfter(docs));
  });
});
