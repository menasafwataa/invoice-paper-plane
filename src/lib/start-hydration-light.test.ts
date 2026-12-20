import "fake-indexeddb/auto";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it } from "vitest";
import { hydrateOfflineCache, resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import type { Invoice, InvoiceItem, Payment } from "./types";

/**
 * **البداية ما تحمّلش القوايم الثقيلة** (٢٠ ديسمبر ٢٠٢٦، مينا: «عايزين نقلل ده خالص» — موبايلات
 * المناديب أقل من ٢ جيجا).
 *
 * قبل كده البداية كانت بتحوّل **كل** السجلات لكاش الاستعلامات: ٦٧ ألف سطر بنود و٣٣٠٠ سند و١٠٧٣٢
 * فاتورة في الذاكرة قبل أول شاشة. دلوقتي: البنود والسندات بيتقراوا وقت الحاجة من التخزين.
 */
const UID = "u-start";

const invoice = (i: number): Invoice =>
  ({ id: `inv-${i}`, number: String(1000 + i), invoice_type: "credit_sale", party_id: `c${i % 5}`, total: 700, paid_amount: 0, stock_applied: true, created_at: "2026-12-20T10:00:00.000Z" }) as unknown as Invoice;

describe("تحميل البداية", () => {
  beforeEach(async () => {
    resetOfflineCacheForTests();
    await writeOfflineEntry(UID, "invoices", { data: Array.from({ length: 300 }, (_, i) => invoice(i)), savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await writeOfflineEntry(UID, "invoice_items", { data: Array.from({ length: 1_800 }, (_, i) => ({ id: `l-${i}`, invoice_id: `inv-${i % 300}`, product_id: "p1", qty: 1, price: 100, total: 100 })) as unknown as InvoiceItem[], savedAt: Date.now(), queryKey: ["invoice_items"] } as never);
    await writeOfflineEntry(UID, "payments", { data: Array.from({ length: 200 }, (_, i) => ({ id: `pay-${i}`, party_id: "c1", party_type: "customer", direction: "in", amount: 100 })) as unknown as Payment[], savedAt: Date.now(), queryKey: ["payments"] } as never);
  });

  it("الفواتير بتتحمّل، والبنود والسندات لأ", async () => {
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, UID, null);
    expect((qc.getQueryData<Invoice[]>(["invoices"]) ?? []).length).toBe(300);
    expect(qc.getQueryData(["invoice_items"])).toBeUndefined();
    expect(qc.getQueryData(["payments"])).toBeUndefined();
  });
});
