import "fake-indexeddb/auto";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { hydrateOfflineCache, readOfflineEntry, releaseSnapshotCache, resetOfflineCacheForTests, snapshotCacheKeys, writeOfflineEntry } from "./offline-cache";

/**
 * **تقرير الذاكرة بالأرقام** (٢٠ ديسمبر ٢٠٢٦، مينا: الرقم طلع ١٠٧٧ ميجا بعد ما كان ٣٦٨).
 *
 * بيكتب نسخة جهاز بأحجام مينا الحقيقية، وبينفّذ نفس مسار الفتح (تحميل البداية → تفضية النسخة →
 * قراءة شاشة للبنود والسندات)، وبينشر حجم كل كاش بالبايت وعدد كائناته.
 */
const UID = "u-report";
// تقرير مش حارس: بيتشغّل بالأمر BENCH_MEM=1 (بياخد ذاكرة كبيرة في السويت العادية).
const N_INV = Number(process.env["BENCH_MEM"] ?? 0) ? 10_732 : 500;
const N_LINES = Number(process.env["BENCH_MEM"] ?? 0) ? 67_000 : 3_000;
const N_PAY = 3_300;
const N_PRODUCTS = 4_000;
const N_PARTIES = 400;

const MB = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;
const heap = () => MB(process.memoryUsage().heapUsed);
const bytes = (v: unknown) => (typeof v === "string" ? v.length : JSON.stringify(v)?.length ?? 0);

function invoice(i: number) {
  return {
    id: `inv-${i}`,
    number: String(1000 + i),
    invoice_type: i % 7 === 0 ? "purchase" : "credit_sale",
    party_id: `c${i % N_PARTIES}`,
    party_name: `عميل ${i % N_PARTIES}`,
    party_phone: "01000000000",
    subtotal: 700, discount: 0, discount_kind: "amount", discount_pct: 0,
    extra_total: 0, total: 700, paid_amount: 0, paid_parts: [],
    refund_kind: null, refund_cash: 0, notes: null, ref_invoice_id: null,
    stock_applied: true, warehouse_id: "w1", company_id: "co", created_by: "u1", branch_id: "b1",
    created_at: new Date(Date.UTC(2025, 0, 1) + i * 3600_000).toISOString(),
  };
}

describe("تقرير الذاكرة على أحجام مينا", () => {
  it("بيطبع حجم كل مجموعة بالبايت وبالذاكرة", async () => {
    resetOfflineCacheForTests();
    const invoices = Array.from({ length: N_INV }, (_, i) => invoice(i));
    const items = Array.from({ length: N_LINES }, (_, i) => ({
      id: `l-${i}`, invoice_id: `inv-${i % N_INV}`, product_id: `p${i % N_PRODUCTS}`,
      product_name: `صنف ${i % N_PRODUCTS}`, qty: 2, price: 100, total: 200, discount: 0,
      unit: "قطعة", unit_cost: 70, promo_discount: 0, unit_factor: 1,
    }));
    const payments = Array.from({ length: N_PAY }, (_, i) => ({ id: `pay-${i}`, party_id: `c${i % N_PARTIES}`, party_type: "customer", direction: "in", amount: 500, method: "نقدي", paid_at: "2026-12-20T10:00:00.000Z", invoice_id: null }));
    const products = Array.from({ length: N_PRODUCTS }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, code: `C${i}`, unit: "قطعة", sale_price: 100, cost_price: 70, qty: 10, min_qty: 0 }));
    const parties = Array.from({ length: N_PARTIES }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, phone: "01000000000", opening_balance: 0 }));

    console.log(`[حجم] فواتير ${MB(bytes(invoices))} ميجا · بنود ${MB(bytes(items))} ميجا · سندات ${MB(bytes(payments))} ميجا · أصناف ${MB(bytes(products))} ميجا · أطراف ${MB(bytes(parties))} ميجا`);
    const afterBuild = heap();

    await writeOfflineEntry(UID, "invoices", { data: invoices, savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await writeOfflineEntry(UID, "invoice_items", { data: items, savedAt: Date.now(), queryKey: ["invoice_items"] } as never);
    await writeOfflineEntry(UID, "payments", { data: payments, savedAt: Date.now(), queryKey: ["payments"] } as never);
    await writeOfflineEntry(UID, "products", { data: products, savedAt: Date.now(), queryKey: ["products"] } as never);
    await writeOfflineEntry(UID, "customers", { data: parties, savedAt: Date.now(), queryKey: ["customers"] } as never);
    // صف لكل فاتورة، زي شاشة الفاتورة بتحفظ نسختها.
    for (let i = 0; i < 200; i += 1) await writeOfflineEntry(UID, `invoice:inv-${i}`, { data: invoice(i), savedAt: Date.now() } as never);
    const afterWrite = heap();

    const qc = new QueryClient();
    await hydrateOfflineCache(qc, UID, null);
    const afterHydrate = heap();
    const cacheBytes = qc.getQueryCache().getAll().reduce((n, q) => n + bytes(q.state.data), 0);

    releaseSnapshotCache();
    const afterRelease = heap();

    // كتابة ٢٠٠ نسخة فاتورة زي ما بيحصل وهو شغال (كل كتابة كانت بتقرا النسخة كلها قبل الإصلاح).
    for (let i = 200; i < 400; i += 1) await writeOfflineEntry(UID, `invoice:inv-${i}`, { data: invoice(i), savedAt: Date.now() } as never);
    const afterWrites = heap();

    const itemsRead = await readOfflineEntry<unknown[]>("invoice_items", UID);
    const afterItemsRead = heap();
    const paysRead = await readOfflineEntry<unknown[]>("payments", UID);
    const afterPaysRead = heap();

    console.log(
      `[ذاكرة] بناء البيانات ${afterBuild} · بعد الكتابة ${afterWrite} · بعد تحميل البداية ${afterHydrate}` +
        ` · بعد تفضية النسخة ${afterRelease} · بعد ٢٠٠ كتابة ${afterWrites} · بعد قراءة البنود ${afterItemsRead} · بعد قراءة السندات ${afterPaysRead} (ميجا)`,
    );
    console.log(`[كاش] اللي في كاش الاستعلامات بعد البداية: ${MB(cacheBytes)} ميجا · مفاتيح النسخة في الذاكرة: ${snapshotCacheKeys()}`);
    console.log(`[قوايم] بنود مقروءة ${(itemsRead as unknown[]).length} · سندات مقروءة ${(paysRead as unknown[]).length}`);

    expect((itemsRead as unknown[]).length).toBe(N_LINES);
  }, 300_000);
});
