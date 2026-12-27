import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **ملف قديم بلا `stock_movements`** (٢٤ ديسمبر ٢٠٢٦): الاستعادة بتشتق الحركة من بنود الفواتير،
 * فشاشة الحركة بتعرض خروج ٢ والمتوفر ٨ — مش «مفيش حركات» وصنف ١٠.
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

const oldFile = {
  products: [{ id: "p1", name: "صنف", qty: 10 }],
  invoices: [{ id: "i1", invoice_type: "cash_sale", number: "1", created_at: "2026-12-20T10:00:00+02:00", total: 100 }],
  invoice_items: [{ id: "l1", invoice_id: "i1", product_id: "p1", qty: 2, unit_factor: 1, price: 50 }],
};

describe("الاستعادة بتشتق حركات المخزون", () => {
  beforeEach(() => {
    for (const k of Object.keys(mirror)) delete mirror[k];
  });

  it("ملف قديم: حركة خروج ٢ اتكتبت، والمتوفر ٨", async () => {
    const r = await restoreToDevice(oldFile, { userId: "u1" });
    const moves = (mirror["stock_movements"] as Array<{ qty: number; kind: string }>) ?? [];
    expect(r.movementsDerived).toBe(1);
    expect(moves.length).toBe(1);
    expect(moves[0]?.qty).toBe(-2);
    expect(moves[0]?.kind).toBe("invoice");
    const invoices = (mirror["invoices"] as Array<Record<string, unknown>>).map((i) => ({
      ...i,
      invoice_items: mirror["invoice_items"],
    }));
    const shown = applySavedStockAfterCounts((mirror["products"] as never[]) ?? [], invoices as never[], new Map(), new Set()) as Array<{
      qty: number;
    }>;
    expect(Number(shown[0]?.qty)).toBe(8);
  });

  it("ملف فيه حركات: ما بنشتقش حاجة، والملف هو المصدر", async () => {
    const r = await restoreToDevice(
      { ...oldFile, stock_movements: [{ id: "m1", product_id: "p1", qty: -2, kind: "invoice" }] },
      { userId: "u1" },
    );
    expect(r.movementsDerived).toBe(0);
    expect((mirror["stock_movements"] as unknown[]).length).toBe(1);
  });
});
