import { describe, expect, it, vi } from "vitest";
import type { Invoice, InvoiceItem } from "./types";

const LINES = Number(process.env["BENCH_LINES"] ?? 0);
const INVOICES = Number(process.env["BENCH_INVOICES"] ?? 10837);
const MB = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() { return m.size; },
    clear: () => m.clear(),
    getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null),
    key: (i: number) => [...m.keys()][i] ?? null,
    removeItem: (k: string) => { m.delete(k); },
    setItem: (k: string, v: string) => { m.set(k, String(v)); },
  } as Storage;
}

describe.skipIf(!LINES)(`تكلفة بنود الفواتير على ${LINES} سطر`, () => {
  it("وقت القراءة + الرام + حساب المخزون", async () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const cache = await import("./offline-cache");
    const { attachLinesToInvoices } = await import("./data");
    const { applySavedStockAfterCounts } = await import("./stock-onhand");
    const uid = "u-cost";

    const headers = Array.from({ length: INVOICES }, (_, i) => ({
      id: `inv-${i}`, number: String(1000 + i), invoice_type: i % 9 === 0 ? "purchase" : "credit_sale",
      party_id: `p-${i % 200}`, party_name: `عميل ${i % 200}`, total: 100 + (i % 900), paid_amount: 0,
      created_at: new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(), stock_applied: false,
    })) as unknown as Invoice[];
    const lines = Array.from({ length: LINES }, (_, i) => ({
      id: `l-${i}`, invoice_id: `inv-${i % INVOICES}`, product_id: `pr-${i % 400}`, product_name: `صنف ${i % 400}`,
      qty: 1 + (i % 5), price: 10, total: 10 + (i % 5), discount: 0, unit: null, unit_cost: 5, unit_factor: 1,
    })) as unknown as InvoiceItem[];

    const before = process.memoryUsage();
    await cache.writeOfflineEntry(uid, "invoices", { data: headers, savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await cache.writeOfflineEntry(uid, "invoice_items", { data: lines, savedAt: Date.now(), queryKey: ["invoice_items"] } as never);
    const textLines = JSON.stringify(lines).length;
    console.log(`[حجم] ${LINES} سطر = ${MB(textLines)} ميجا نص · ${INVOICES} فاتورة = ${MB(JSON.stringify(headers).length)} ميجا`);

    const t0 = performance.now();
    const readLines = (await cache.readOfflineEntry<InvoiceItem[]>("invoice_items", uid)) as InvoiceItem[];
    const t1 = performance.now();
    const readHeads = (await cache.readOfflineEntry<Invoice[]>("invoices", uid)) as Invoice[];
    const t2 = performance.now();
    console.log(`[قراءة] بنود ${Math.round(t1 - t0)} مللي · فواتير ${Math.round(t2 - t1)} مللي`);

    const t3 = performance.now();
    const joined = attachLinesToInvoices(readHeads, readLines, null);
    const t4 = performance.now();
    console.log(`[ضم] ${Math.round(t4 - t3)} مللي`);

    const t5 = performance.now();
    const products = Array.from({ length: 400 }, (_, i) => ({ id: `pr-${i}`, name: `صنف ${i}`, qty: 0 })) as never;
    applySavedStockAfterCounts(products, joined, new Map());
    const t6 = performance.now();
    console.log(`[حساب المخزون] ${Math.round(t6 - t5)} مللي`);

    // **القراءة الباردة**: على التليفون الصف مش في الذاكرة، فالتكلفة الحقيقية هي فك نص الميجابايتات.
    const entryText = JSON.stringify({ data: lines, savedAt: Date.now() });
    const tc0 = performance.now();
    const parsed = JSON.parse(entryText) as { data: InvoiceItem[] };
    const tc1 = performance.now();
    console.log(`[بارد] فك ${MB(entryText.length)} ميجا JSON = ${Math.round(tc1 - tc0)} مللي · ${parsed.data.length} سطر`);

    const after = process.memoryUsage();
    console.log(`[رام] heap ${MB(before.heapUsed)} → ${MB(after.heapUsed)} (+${MB(after.heapUsed - before.heapUsed)}) · rss ${MB(before.rss)} → ${MB(after.rss)} (+${MB(after.rss - before.rss)})`);
    expect(joined.length).toBe(INVOICES);
  }, 300_000);
});
