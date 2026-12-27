import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import type { Invoice, InvoiceItem, Product } from "./types";

/**
 * **فاتورة شراء جديدة بتزوّد المخزون المخزّن لحظة الحفظ** (٢٧ ديسمبر ٢٠٢٦، بعد فتح
 * `APPLY_STOCK_ON_SAVE` بقرار مينا).
 *
 * التست ده بيفشل قبل الفتح: `applyStockDelta` كان بيعدّل نسخة الاستعلام في الذاكرة بس، وأول إعادة
 * تحميل ترجّع الرقم القديم — فالصنف يفضل زي ما هو بعد فاتورة شراء. بعد الفتح لازم يتكتب صف
 * `product` في طابور الكتابة بالكمية الجديدة، والرقم في الذاكرة يتغيّر في نفس اللحظة.
 */
const writes: Array<{ op: string; args: Record<string, unknown> }> = [];

vi.mock("./write-queue", () => ({
  writeOrQueue: async (w: { op: string; args: Record<string, unknown> }) => {
    writes.push(w);
    return { qid: `q-${writes.length}` };
  },
}));

vi.mock("./auth-session", () => ({
  storedUserId: () => "u1",
  storedSession: () => null,
}));

const product = (id: string, qty: number): Product =>
  ({ id, name: `صنف ${id}`, qty, unit: "قطعة", price: 10, cost: 8, company_id: "c1" }) as unknown as Product;

const purchase = { id: "inv-1", invoice_type: "purchase", warehouse_id: "w1", created_at: "2026-12-27T10:00:00.000Z" } as unknown as Invoice;
const line = { id: "l1", invoice_id: "inv-1", product_id: "p1", qty: 5, unit_factor: 1, price: 8, total: 40 } as unknown as InvoiceItem;

describe("فاتورة الشراء بتزوّد المخزون المخزّن", () => {
  it("الرقم في الذاكرة بيتغيّر، وصف `product` بيتكتب في الطابور", async () => {
    const { applyInvoiceStockToDevice } = await import("./invoice-cache");
    const qc = new QueryClient();
    qc.setQueryData(["products"], [product("p1", 10), product("p2", 3)]);
    writes.length = 0;

    applyInvoiceStockToDevice(qc, purchase, [line]);
    // الكتابة بتحصل في ميكروتاسك بعد التعديل.
    await new Promise((r) => setTimeout(r, 0));

    const rows = qc.getQueryData<Product[]>(["products"]) ?? [];
    expect(rows.find((p) => p.id === "p1")?.qty).toBe(15);
    expect(rows.find((p) => p.id === "p2")?.qty).toBe(3);

    const written = writes.filter((w) => w.op === "product");
    expect(written).toHaveLength(1);
    const args = written[0]?.args as { id: string; payload: { qty: number }; qtyBefore: number };
    expect(args.id).toBe("p1");
    expect(args.payload.qty).toBe(15);
    expect(args.qtyBefore).toBe(10);
  });

  it("فاتورة بيع بتنقص المخزون المخزّن", async () => {
    const { applyInvoiceStockToDevice } = await import("./invoice-cache");
    const qc = new QueryClient();
    qc.setQueryData(["products"], [product("p1", 10)]);
    writes.length = 0;

    const sale = { ...purchase, id: "inv-2", invoice_type: "cash_sale" } as unknown as Invoice;
    applyInvoiceStockToDevice(qc, sale, [line]);
    await new Promise((r) => setTimeout(r, 0));

    expect((qc.getQueryData<Product[]>(["products"]) ?? []).find((p) => p.id === "p1")?.qty).toBe(5);
    expect(writes.filter((w) => w.op === "product")).toHaveLength(1);
  });
});
