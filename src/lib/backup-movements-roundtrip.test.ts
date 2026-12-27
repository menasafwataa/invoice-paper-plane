import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
class NodeFile extends NodeBlob {
  name: string;
  lastModified = Date.now();
  constructor(parts: BlobPart[], name: string, opts?: BlobPropertyBag) {
    super(parts as ConstructorParameters<typeof NodeBlob>[0], opts);
    this.name = name;
  }
}
globalThis.File = NodeFile as unknown as typeof File;
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **دورة كاملة: تصدير ← استعادة، والحركة موجودة** (٢٤ ديسمبر ٢٠٢٦).
 *
 * الملف كان بيطلع بلا `stock_movements` (الفواتير في الميرور مالهاش بنود جوّاها، فالاشتقاق كان
 * بيرجع فاضي)، والاستعادة تسيب شاشة الحركة «مفيش حركات». التست ده بيمشي الدورة كاملة:
 * صنف ١٠ → بيع ٢ → الملف → استعادة على مخزن نضيف → المتوفر ٨ والحركة خروج ٢.
 */
const mirror: Record<string, unknown> = {};
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirror[key]),
    writeOfflineEntry: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
      mirror[key] = entry.data;
    }),
    writeOfflineEntryOnly: vi.fn(async (_userId: string, key: string, entry: { data: unknown }) => {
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

const { buildDeviceBackup, DEVICE_COPIES } = await import("./backup");
const { restoreToDevice } = await import("./restore-local");
const { applySavedStockAfterCounts } = await import("./stock-onhand");

const seed = () => {
  for (const k of Object.keys(mirror)) delete mirror[k];
  for (const t of Object.keys(DEVICE_COPIES)) mirror[t] = [];
  mirror["products"] = [{ id: "p1", name: "صنف", qty: 10, cost_price: 5 }];
  mirror["invoices"] = [
    { id: "i1", invoice_type: "cash_sale", number: "1", created_at: "2026-12-20T10:00:00+02:00", total: 100, party_id: null },
  ];
  mirror["invoice_items"] = [{ id: "l1", invoice_id: "i1", product_id: "p1", qty: 2, unit_factor: 1, price: 50 }];
};

describe("دورة التصدير والاستعادة مع الحركات", () => {
  beforeEach(seed);

  it("الملف بيشيل حركة الخروج، والاستعادة بترجّع المتوفر ٨", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    const moves = (file["stock_movements"] ?? []) as Array<{ qty: number }>;
    expect(moves.length).toBe(1);
    expect(moves[0]?.qty).toBe(-2);
    const meta = file["_meta"] as Record<string, unknown>;
    expect(meta["items_expected"]).not.toBeNull();
    expect(typeof meta["items_expected"]).toBe("number");

    seed();
    for (const k of Object.keys(mirror)) delete mirror[k];
    const r = await restoreToDevice(file, { userId: "u1" });
    const restoredMoves = (mirror["stock_movements"] ?? []) as Array<{ qty: number }>;
    expect(restoredMoves.length).toBe(1);
    expect(restoredMoves[0]?.qty).toBe(-2);
    expect(r.movementsDerived ?? 0).toBe(0);
    const invoices = (mirror["invoices"] as Array<Record<string, unknown>>).map((i) => ({
      ...i,
      invoice_items: mirror["invoice_items"],
    }));
    const shown = applySavedStockAfterCounts(
      (mirror["products"] as never[]) ?? [],
      invoices as never[],
      new Map(),
      new Set(),
    ) as Array<{ qty: number }>;
    expect(Number(shown[0]?.qty)).toBe(8);
  });

  it("الجدول الفاضي على الجهاز مش «ناقص»", async () => {
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    const meta = file["_meta"] as Record<string, unknown>;
    const missing = (meta["missing"] ?? []) as string[];
    expect(missing).not.toContain("cheques");
    expect(missing).not.toContain("expenses");
  });
});
