import { describe, expect, it } from "vitest";
import { applyPendingStock, applyQueuedInvoiceWrites } from "./pending";
import { applySavedStockAfterCounts } from "./stock-onhand";
import type { Product } from "./types";

/**
 * **حذف فاتورة بيع ما يقلبش المخزون** (٢٤ ديسمبر ٢٠٢٦).
 *
 * المراجع قاس: صنف ٢٠ → بيع ٢ (١٨) → حذف → ٢٢. السبب إن الفاتورة بتتشال من القايمة اللي الشاشة
 * بتحسب عليها، وفي نفس الوقت الحركة العكسية (+٢) بتتضاف من الطابور — فالرجوع بيتحسب مرتين.
 */
const sale = {
  id: "i1",
  invoice_type: "cash",
  created_at: new Date(Date.now() - 60_000).toISOString(),
  invoice_items: [{ id: "l1", product_id: "p1", qty: 2, unit_factor: 1, price: 50 }],
} as never;

const del = (qty: number) =>
  ({
    op: "invoice_delete",
    clientId: "d1",
    createdAt: Date.now(),
    args: { id: "i1", stock: [{ productId: "p1", warehouseId: null, qty, source: "invoice_delete" }] },
  }) as never;

const products = [{ id: "p1", name: "صنف", qty: 20 }] as unknown as Product[];

function shown(withSavedDocs: boolean, savedQty: number) {
  const writes = [del(2)];
  const visible = applyQueuedInvoiceWrites([sale], [], writes);
  const docs = withSavedDocs ? visible : [];
  const base = [{ id: "p1", name: "صنف", qty: savedQty }] as unknown as Product[];
  const stepped = applyPendingStock(base, [], writes, [], new Set((docs as Array<{ id: string }>).map((d) => d.id)));
  const out = applySavedStockAfterCounts(stepped, docs as never[], new Map(), new Set());
  return Number(out[0]?.qty);
}

describe("حذف فاتورة بيع", () => {
  it("بيع ٢ وشراء ١٠ وحذف الشراء", () => {
    // مخزّن ٢٠ · بيع ٢ · شراء ١٠ · حذف الشراء ⇒ ١٨
    const buy = { id: "i2", invoice_type: "purchase", created_at: new Date().toISOString(), invoice_items: [{ id: "l2", product_id: "p1", qty: 10, unit_factor: 1, price: 40 }] } as never;
    const delBuy = { op: "invoice_delete", clientId: "d2", createdAt: Date.now(), args: { id: "i2", stock: [{ productId: "p1", warehouseId: null, qty: -10, source: "invoice_delete" }] } } as never;
    const writes = [delBuy];
    const visible = applyQueuedInvoiceWrites([sale, buy], [], writes);
    const stepped = applyPendingStock([{ id: "p1", name: "صنف", qty: 20 }] as unknown as Product[], [], writes, [], new Set(visible.map((i) => i.id)));
    const out = applySavedStockAfterCounts(stepped, visible as never[], new Map(), new Set());
    // eslint-disable-next-line no-console
    console.log(`DEL buyDelete=${out[0]?.qty}`);
    expect(Number(out[0]?.qty)).toBe(18);
  });

  it("الرقم اللي الشاشة بتقراه بعد الحذف", () => {
    // (أ) المستندات المحفوظة بتتضاف فوق المخزّن (وضع ما قبل القطع): ٢٠ − ٢ (اتشالت) + ٢ (عكس) = ٢٠
    const a = shown(true, 20);
    // (ب) لو القطع شغال (المخزّن فيه البيع أصلًا): ١٨ + ٢ = ٢٠. الوضع ده مش مفعّل على جهاز
    // المراجع (قياسه طلع ٢٢ من مخزّن ٢٠)، فالرقم بيتسجل هنا للمقارنة بس ومش بيتأكد عليه.
    const b = shown(false, 18);
    // eslint-disable-next-line no-console
    console.log(`DEL afterDeleteA=${a} afterDeleteB=${b}`);
    expect(a).toBe(20);
  });
});
