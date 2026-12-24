import { describe, expect, it } from "vitest";
import { applyPendingStock, pendingAsInvoices } from "./pending";
import { applySavedStockAfterCounts, documentStockMap } from "./stock-onhand";
import type { Invoice, Product } from "./types";

/**
 * **قايمة واحدة للأصناف والمخزون وحركة الصنف** (٢٤ ديسمبر ٢٠٢٦، ٣٣٩/٣٤٦).
 *
 * صنف رصيده الافتتاحي ٢٠ (رقم يدخله المندوب، ما يتغيّرش أبدًا) اتباع منه ٢. الحارس بيثبّت:
 * الشاشة والحركة يقولوا **١٨** في كل حالات الطابور — بما فيها الفاتورة اللي اتعلّمت «اتبعت» ومش
 * في ميرور الجهاز، والفاتورة الموجودة في الاتنين. وكانت بتطلع ٢٠ لأن المستند كان بيتشال من الحساب
 * كأنه «طابور» والطابور مش بيحسبه (معلّم «اتبعت»)، فمحدش يحسبه.
 */
const product = (qty: number) =>
  ({ id: "p1", name: "صنف", qty, unit: "قطعة", cost_price: 10, sale_price: 15, created_at: "2026-12-24T08:00:00.000Z" }) as unknown as Product;
const saleRow = (sent: boolean) =>
  ({
    localId: "inv-sale",
    invoiceSent: sent,
    kind: "new",
    createdAt: Date.parse("2026-12-24T09:00:00.000Z"),
    invoice: {
      id: "inv-sale", number: "00002", invoice_type: "cash_sale", party_id: null, party_name: "عميل",
      total: 30, paid_amount: 30, subtotal: 30, created_at: "2026-12-24T09:00:00.000Z",
    },
    items: [{ product_id: "p1", qty: 2, unit_factor: 1, price: 15, total: 30 }],
  }) as never;
const mirrorSale = () =>
  ({
    id: "inv-sale", number: "00002", invoice_type: "cash_sale", party_id: null, total: 30, paid_amount: 30,
    created_at: "2026-12-24T09:00:00.000Z", invoice_items: [{ product_id: "p1", qty: 2, unit_factor: 1 }],
  }) as unknown as Invoice;

function numbers(mirror: Invoice[], queue: unknown[]) {
  const products = [product(20)];
  // نفس ما بتعمله شاشة الأصناف: المحفوظ + كل صفوف الطابور، بمعرّف واحد، والاستثناء للي اتحسب في الطابور بس.
  const seen = new Set<string>();
  const docs = [...mirror, ...queue.map((q) => ({ id: (q as { localId: string }).localId, ...(q as { invoice: object }).invoice, invoice_items: (q as { items: unknown[] }).items }) as unknown as Invoice)]
    .filter((d) => (d.id && seen.has(d.id) ? false : (seen.add(d.id), true)));
  const applied = pendingAsInvoices(queue as never);
  const skip = new Set(applied.map((q) => q.id));
  const screen = applySavedStockAfterCounts(applyPendingStock(products, applied, [] as never, queue as never), docs, new Map(), skip)[0]!.qty;
  const movement = documentStockMap(products, docs).get("p1");
  return { screen, movement, docs: docs.length };
}

describe("صنف ٢٠ ← بيع ٢ = ١٨ في الأصناف والمخزون وحركة الصنف", () => {
  it("الفاتورة في الطابور معلّمة «اتبعت» ومش في ميرور الجهاز", () => {
    expect(numbers([], [saleRow(true)])).toMatchObject({ screen: 18, movement: 18, docs: 1 });
  });
  it("الفاتورة في الطابور لسه ما اتبعتتش", () => {
    expect(numbers([], [saleRow(false)])).toMatchObject({ screen: 18, movement: 18, docs: 1 });
  });
  it("الفاتورة في الميرور وفي الطابور مع بعض — مستند واحد", () => {
    expect(numbers([mirrorSale()], [saleRow(true)])).toMatchObject({ screen: 18, movement: 18, docs: 1 });
  });
});
