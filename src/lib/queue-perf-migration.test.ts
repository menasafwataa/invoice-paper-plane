import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الأداء قبل الترحيل وبعده** (٢٤ ديسمبر ٢٠٢٦): المراجع قاس قايمة الطلبيات ٤٢٨ مللي والطابور فيه
 * ٤٩ عملية. هنا بنقيس نفس مسار الشاشات (قراءة الطابور + بناء الأصناف المعلّقة + الدمج) عند ٦٠٠
 * عملية — اللي يقرب من بيانات مينا (٣٨٥ صنف + ٢١٨ طرف) — قبل الترحيل وبعده على نفس البيانات.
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
  args: {
    payload: {
      id: null,
      name: `صنف رقم ${i} كرتونة كبيرة`,
      code: String(i),
      unit: "كرتونة",
      sale_price: 120,
      cost_price: 95,
      qty: 0,
      company_id: "co",
      created_at: "2026-12-24T00:00:00.000Z",
    },
  },
});

const N = 600;

beforeEach(() => {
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
  store[`owrites-v1:${UID}`] = JSON.stringify(Array.from({ length: N }, (_, i) => productWrite(i)));
  mirrors["products"] = [];
});

const ms = (f: () => void): number => {
  const t0 = performance.now();
  f();
  return Math.round((performance.now() - t0) * 100) / 100;
};

describe("أداء مسار الشاشات مع ٦٠٠ عملية في الطابور", () => {
  it("قبل الترحيل وبعده", async () => {
    const { readWrites } = await import("./write-queue");
    const { pendingAsProducts, mergePendingProducts } = await import("./pending");
    const { migrateLocalQueueToDevice } = await import("./queue-migrate");

    const beforeRead = ms(() => {
      readWrites(UID);
    });
    const writes = readWrites(UID);
    const beforeBuild = ms(() => {
      pendingAsProducts(writes);
    });
    const pending = pendingAsProducts(writes);
    const mirrorRows = Array.from({ length: N }, (_, i) => ({ id: `c${i}`, name: `صنف رقم ${i}`, qty: 0 })) as never[];
    const beforeMerge = ms(() => {
      mergePendingProducts(mirrorRows, pending);
    });

    await migrateLocalQueueToDevice(UID);

    const afterRead = ms(() => {
      readWrites(UID);
    });
    const afterWrites = readWrites(UID);
    const afterBuild = ms(() => {
      pendingAsProducts(afterWrites);
    });
    const afterMerge = ms(() => {
      mergePendingProducts((mirrors["products"] as never[]) ?? [], pendingAsProducts(afterWrites));
    });

    // eslint-disable-next-line no-console
    console.log(
      `PERF n=${N} readBefore=${beforeRead}ms buildBefore=${beforeBuild}ms mergeBefore=${beforeMerge}ms | readAfter=${afterRead}ms buildAfter=${afterBuild}ms mergeAfter=${afterMerge}ms queueAfter=${afterWrites.length}`,
    );
    expect(afterWrites.length).toBe(0);
    expect((mirrors["products"] as unknown[]).length).toBe(N);
  }, 60_000);
});
