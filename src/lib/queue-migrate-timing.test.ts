import { describe, expect, it, vi } from "vitest";

/**
 * **الترحيل بياخد كام على جهاز فيه ٦٠٠ عملية؟** (٢٤ ديسمبر ٢٠٢٦): ده هيحصل عند مينا أول ما يفتح
 * البرنامج بعد التحديث، فلازم يكون رقم مقاس مش تقدير.
 */
const UID = "u1";
const store: Record<string, string> = {};
const mirrors: Record<string, unknown[]> = {};

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirrors[key]),
    writeOfflineEntry: vi.fn(async (_uid: string, key: string, entry: { data: unknown }) => {
      mirrors[key] = entry.data as unknown[];
    }),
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

const productWrite = (i: number) => ({
  op: "product",
  qid: `W-${i}`,
  clientId: `c${i}`,
  createdAt: 1000 + i,
  attempts: 0,
  local: true,
  args: { payload: { id: null, name: `صنف ${i}`, unit: "كرتونة", sale_price: 120, qty: 0 } },
});

describe("زمن الترحيل", () => {
  it("٦٠٠ عملية", async () => {
    for (const k of Object.keys(store)) delete store[k];
    for (const k of Object.keys(mirrors)) delete mirrors[k];
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
      key: (i: number) => Object.keys(store)[i] ?? null,
      get length() {
        return Object.keys(store).length;
      },
      clear: () => {
        for (const k of Object.keys(store)) delete store[k];
      },
    });
    store[`owrites-v1:${UID}`] = JSON.stringify(Array.from({ length: 600 }, (_, i) => productWrite(i)));
    mirrors["products"] = [];
    const { migrateLocalQueueToDevice } = await import("./queue-migrate");
    const t0 = performance.now();
    const r = await migrateLocalQueueToDevice(UID);
    const took = Math.round(performance.now() - t0);
    // eslint-disable-next-line no-console
    console.log(`MIGRATE_TIME ops=600 applied=${r.applied} took=${took}ms`);
    expect(r.applied).toBe(600);
  }, 60_000);
});
