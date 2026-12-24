import { describe, expect, it, vi } from "vitest";

/**
 * **الترحيل بياخد كام على جهاز فيه ٦٠٠ عملية؟** (٢٤ ديسمبر ٢٠٢٦): ده هيحصل عند مينا أول ما يفتح
 * البرنامج بعد التحديث، فلازم يكون رقم مقاس مش تقدير.
 */
const UID = "u1";
const store: Record<string, string> = {};
const mirrors: Record<string, unknown[]> = {};

vi.mock("@/lib/offline-cache", () => ({
  readOfflineEntry: vi.fn(async (key: string) => mirrors[key]),
  writeOfflineEntry: vi.fn(async (_uid: string, key: string, entry: { data: unknown }) => {
    mirrors[key] = entry.data as unknown[];
  }),
}));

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
