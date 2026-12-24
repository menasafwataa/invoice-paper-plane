import { describe, expect, it, vi } from "vitest";
import type { Invoice } from "./types";

const N = Number(process.env["BENCH_INVOICES"] ?? 10837);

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

function rows(n: number): Invoice[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `inv-${i}`,
    number: String(1000 + i),
    invoice_type: i % 9 === 0 ? "purchase" : "credit_sale",
    party_id: `p-${i % 200}`,
    party_name: `عميل ${i % 200}`,
    total: 100 + (i % 900),
    paid_amount: i % 3 === 0 ? 50 : 0,
    created_at: new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(),
    invoice_items: Array.from({ length: 3 }, (_, j) => ({ id: `it-${i}-${j}`, product_id: `pr-${j}`, name: `صنف ${j}`, qty: 1, price: 10, total: 10 })),
  })) as unknown as Invoice[];
}

describe.skipIf(!process.env["BENCH_INVOICES"])("قياس مسار الحفظ على الجهاز", () => {
  it("بنسجل زمن rememberLocalInvoice و writeOfflineEntry على قايمة كبيرة", async () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const cache = await import("./offline-cache");
    const invCache = await import("./invoice-cache");
    const uid = "u-bench";
    const list = rows(N);
    for (const name of ["invoices", "invoices_full", "invoices_page", "invoices_recent"]) {
      await cache.writeOfflineEntry(uid, name, { data: list, savedAt: Date.now(), queryKey: [name] } as never);
    }
    const text = JSON.stringify(list);
    console.log(`[حجم] ${N} فاتورة · ${Math.round((text.length / 1024 / 1024) * 10) / 10} ميجا نص`);

    const one = rows(1)[0]!;
    const t0 = performance.now();
    await invCache.rememberLocalInvoice(uid, { ...one, id: "inv-new", party_id: "p-7" });
    const t1 = performance.now();
    console.log(`[rememberLocalInvoice] ${Math.round(t1 - t0)} مللي`);
    const tf0 = performance.now();
    await invCache.flushPendingLocalInvoices();
    const tf1 = performance.now();
    console.log(`[flushPendingLocalInvoices] ${Math.round(tf1 - tf0)} مللي (في الخلفية)`);

    const t2 = performance.now();
    await cache.writeOfflineEntry(uid, "invoices_full", { data: [one, ...list], savedAt: Date.now(), queryKey: ["invoices_full"] } as never);
    const t3 = performance.now();
    console.log(`[writeOfflineEntry واحدة] ${Math.round(t3 - t2)} مللي`);

    const t4 = performance.now();
    await cache.readOfflineEntry("invoices_full", uid);
    const t5 = performance.now();
    console.log(`[readOfflineEntry واحدة] ${Math.round(t5 - t4)} مللي`);

    expect(t1 - t0).toBeGreaterThan(0);
  }, 300_000);
});
