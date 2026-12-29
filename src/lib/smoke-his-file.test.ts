import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
import { describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

/**
 * **دخان على ملف مينا نفسه** (٣٠ ديسمبر ٢٠٢٦): الاسترجاع، ثم فتح فاتورة، ثم الأرصدة، ثم المخزون —
 * بنفس دوال البرنامج، من غير تليفون. الملف مش موجود في CI، فالتست بيتخطى هناك (`skipIf`).
 */
const FILE = "/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz";
const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/offline-cache")>();
  return {
    ...actual,
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntry: vi.fn(async (_u: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    writeOfflineEntryOnly: vi.fn(async (_u: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    readOfflineEntryAnyName: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntryAnyName: vi.fn(async (_u: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    writeOfflineEntryVerified: vi.fn(async (_u: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
      return true;
    }),
    readLinesMirror: vi.fn(async () => undefined),
    removeOfflineEntry: vi.fn(async (_u: string, key: string) => {
      delete mirror[key];
    }),
    lastUserId: vi.fn(async () => "u1"),
  };
});
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []), writeQueueRows: vi.fn() }));
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => []), writeQueuedRows: vi.fn() }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));
vi.mock("@/lib/scope", () => ({ activeCompanyId: () => null, cacheScope: () => "co:br:u1" }));

const load = () => JSON.parse(gunzipSync(readFileSync(FILE)).toString("utf8")) as Record<string, unknown>;

describe.skipIf(!existsSync(FILE))("دخان على ملف مينا", () => {
  it("استرجاع ← فاتورة ببنودها ← مخزون", async () => {
    const { restoreToDevice } = await import("./restore-local");
    const { invoiceLinesOnDevice } = await import("./invoice-lines-read");
    const file = load();
    for (const k of Object.keys(mirror)) delete mirror[k];
    const r = await restoreToDevice(file, { userId: "u1" });
    const counts = {
      products: (mirror["products"] as unknown[] | undefined)?.length ?? 0,
      invoices: (mirror["invoices"] as unknown[] | undefined)?.length ?? 0,
      lines: (mirror["invoice_items"] as unknown[] | undefined)?.length ?? 0,
    };
    console.log("SMOKE_COUNTS", JSON.stringify({ counts, verified: r.verified, complete: r.complete, diffs: r.diffs.length }));

    // فاتورة من منتصف الملف: بنودها لازم ترجع من المستند أو القايمة المسطّحة، مش من القاعدة.
    const invoices = (mirror["invoices"] as Array<{ id: string; created_at?: string }>) ?? [];
    const pick = invoices[Math.floor(invoices.length / 2)]!;
    const lines = await invoiceLinesOnDevice("u1", pick.id);
    console.log("SMOKE_INVOICE", JSON.stringify({ id: pick.id, lines: lines.length }));

    // الأرصدة من المستندات
    const { deviceBalancesFor } = await import("./party-balances");
    const { tagParties } = await import("./balance-keys");
    const customers = (mirror["customers"] as never[]) ?? [];
    const suppliers = (mirror["suppliers"] as never[]) ?? [];
    const payments = (mirror["payments"] as never[]) ?? [];
    const balances = deviceBalancesFor(tagParties(customers, suppliers), invoices as never, payments);
    console.log("SMOKE_BALANCES", JSON.stringify({ parties: balances.size }));

    // المخزون: مجموع الكميات والقيمة
    const products = (mirror["products"] as Array<{ qty?: number; cost_price?: number }>) ?? [];
    // الرقم اللي الشاشة بتعرضه: الرصيد المخزّن + حركة المستندات بعد آخر جرد (`applySavedStockAfterCounts`).
    const { applySavedStockAfterCounts } = await import("./stock-onhand");
    const { countTimesFromFile } = await import("./stock-count-times");
    const times = new Map(countTimesFromFile(file as never).map((t) => [t.productId, t.at]));
    const shown = applySavedStockAfterCounts(products as never, invoices as never, times);
    const shownQty = shown.reduce((n, p) => n + (Number(p.qty) || 0), 0);
    const shownValue = shown.reduce((n, p) => n + (Number(p.qty) || 0) * (Number((p as { cost_price?: number }).cost_price) || 0), 0);
    console.log("SMOKE_STOCK_SHOWN", JSON.stringify({ qty: Math.round(shownQty * 100) / 100, value: Math.round(shownValue * 100) / 100 }));
    const qty = products.reduce((n, p) => n + (Number(p.qty) || 0), 0);
    const value = products.reduce((n, p) => n + (Number(p.qty) || 0) * (Number(p.cost_price) || 0), 0);
    console.log("SMOKE_STOCK", JSON.stringify({ items: products.length, qty: Math.round(qty * 100) / 100, value: Math.round(value * 100) / 100 }));

    expect(counts.products).toBe(391);
    expect(counts.invoices).toBe(10832);
    expect(counts.lines).toBe(54287);
    expect(lines.length).toBeGreaterThan(0);
  }, 300000);
});
