import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { applyInvoiceStockToDevice } from "./invoice-cache";
import type { Invoice, InvoiceItem, Product } from "./types";

/**
 * **الحفظ بيكتب عملية كمية في نفس سكة شاشة الأصناف** (٢٤ ديسمبر ٢٠٢٦).
 *
 * المراجع فتح `localStorage` ومالقاش ولا عملية `product` بعد الفاتورة — الكود كان بيعدّل الذاكرة بس.
 * الحارس ده بيقرا التخزين زي ما المراجع بيقراه: بعد حفظ فاتورة بيع ٢ على صنف ٢٠، لازم يكون في
 * `owrites-v1:<uid>` عملية `product` بـ`qty: 18` و`qtyBefore: 20`.
 */
const UID = "local-test-user";
const product = { id: "p1", name: "صنف", qty: 20, unit: "قطعة", cost_price: 25, sale_price: 30, created_at: "2026-12-01T08:00:00.000Z" } as unknown as Product;
const items = [{ product_id: "p1", qty: 2, unit_factor: 1, price: 30, total: 60 }] as unknown as InvoiceItem[];
const invoice = { id: "inv-1", number: "00001", invoice_type: "cash_sale", party_id: null, total: 60, paid_amount: 60, created_at: "2026-12-24T13:00:00.000Z", warehouse_id: null } as unknown as Invoice;

function storedOps(): Array<{ op: string; args: { id?: string | null; qtyBefore?: number | null; payload?: { qty?: number } } }> {
  const out: Array<never> = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i)!;
    if (!key.startsWith("owrites-v1:")) continue;
    out.push(...(JSON.parse(localStorage.getItem(key) ?? "[]") as never[]));
  }
  return out;
}

describe("حفظ فاتورة بيع ٢ على صنف ٢٠", () => {
  it("بيكتب عملية product بـ qty 18 و qtyBefore 20 في owrites-v1", async () => {
    localStorage.clear();
    // **جلسة على الجهاز**: `writeOrQueue` بيرجع من غير ما يكتب لو مفيش مستخدم مسجّل.
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ access_token: "t", refresh_token: "r", user: { id: UID } }));
    localStorage.setItem(`owrites-v1:${UID}`, JSON.stringify([]));
    const qc = new QueryClient();
    qc.setQueryData(["products"], [product]);
    applyInvoiceStockToDevice(qc, invoice, items);
    // الكتابة في الطابور غير متزامنة (writeOrQueue) — بنستنى دورة واحدة.
    await new Promise((r) => setTimeout(r, 300));
    const ops = storedOps();
    const qtyOps = ops.filter((o) => o.op === "product" && o.args.id === "p1");
    console.log("ops:", JSON.stringify(qtyOps.map((o) => ({ op: o.op, id: o.args.id, qtyBefore: o.args.qtyBefore, qty: o.args.payload?.qty }))));
    expect(qtyOps.length).toBeGreaterThan(0);
    expect(qtyOps.at(-1)!.args.qtyBefore).toBe(20);
    expect(qtyOps.at(-1)!.args.payload?.qty).toBe(18);
  });
});
