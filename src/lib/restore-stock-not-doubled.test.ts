import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الاستعادة ما بتضاعفش المخزون** (٢٤ ديسمبر ٢٠٢٦).
 *
 * ملف قديم: `qty` هو الرصيد المخزّن (الافتتاحي)، والمستندات بتتحسب فوقه وقت العرض.
 * ملف جديد: `qty` هو المعروض و`qty_stored` هو المخزّن، فالاستعادة بترجّع المخزّن.
 * في الحالتين شاشة المخزون بعد الاستعادة لازم تقول نفس الرقم اللي كان في الملف.
 */
const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntry: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    readLinesMirror: vi.fn(async () => undefined),
    lastUserId: vi.fn(async () => "u1"),
  };
  return {
    ...__m,
    writeOfflineEntryAnyName: async (userId: string, name: string, entry: unknown) => {
      const base = String(name).split(":")[0] ?? "";
      for (const alias of base && base !== name ? [name, base] : [name]) {
        await (__m as any).writeOfflineEntry(userId, alias, entry);
      }
    },
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());
vi.mock("@/lib/offline-queue", () => ({ readQueue: vi.fn(() => []) }));
vi.mock("@/lib/write-queue", () => ({ readWrites: vi.fn(() => []) }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));
vi.mock("@/lib/scope", () => ({ activeCompanyId: () => "co1" }));
vi.mock("@/lib/stock-count-times", () => ({ countTimesOf: () => new Map() }));

const { restoreToDevice } = await import("./restore-local");
const { applySavedStockAfterCounts } = await import("./stock-onhand");

const saleOf2 = {
  invoices: [
    {
      id: "i1",
      invoice_type: "cash_sale",
      created_at: "2026-12-20T10:00:00+02:00",
      party_id: null,
      total: 100,
      paid_amount: 100,
      // الشاشة بتحسب الحركة من البنود اللي جوه الفاتورة نفسها (زي ما الاستعلام بيرجّعها).
      invoice_items: [{ id: "l1", product_id: "p1", qty: 2, unit_factor: 1, price: 50 }],
    },
  ],
  invoice_items: [{ id: "l1", invoice_id: "i1", product_id: "p1", qty: 2, unit_factor: 1, price: 50 }],
};

const screenQty = () => {
  const products = (mirror["products"] as never[]) ?? [];
  const invoices = (mirror["invoices"] as never[]) ?? [];
  const shown = applySavedStockAfterCounts(products, invoices, new Map(), new Set()) as Array<{ qty: number }>;
  return Number(shown[0]?.qty);
};

describe("الاستعادة ما بتضاعفش المخزون", () => {
  beforeEach(() => {
    for (const k of Object.keys(mirror)) delete mirror[k];
  });

  it("ملف قديم (qty = المخزّن ١٠) وفاتورة بيع ٢ → الشاشة ٨", async () => {
    await restoreToDevice({ ...saleOf2, products: [{ id: "p1", name: "صنف", qty: 10 }] }, { userId: "u1" });
    expect(screenQty()).toBe(8);
  });

  it("ملف جديد (qty معروض ٨ و qty_stored ١٠) → الشاشة ٨ برضه", async () => {
    await restoreToDevice({ ...saleOf2, products: [{ id: "p1", name: "صنف", qty: 8, qty_stored: 10 }] }, { userId: "u1" });
    expect(screenQty()).toBe(8);
  });
});
