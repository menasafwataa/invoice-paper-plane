import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **ترحيل المرحلة ١** (٢٤ ديسمبر ٢٠٢٦): الأصناف والعملاء والطلبيات وعروض الأسعار بتتطبّق على
 * قاعدة الجهاز وتتشال من الطابور — من غير ما يتغيّر رقم، ومن غير ما يتكرر صف.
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
  args: { payload: { id: null, name: `صنف ${i}`, unit: "كرتونة", sale_price: 120, cost_price: 95, qty: 0 } },
});

const partyWrite = (i: number) => ({
  op: "party",
  qid: `P-${i}`,
  clientId: `p${i}`,
  createdAt: 2000 + i,
  attempts: 0,
  local: true,
  args: { payload: { id: null, kind: "customer", name: `عميل ${i}`, phone: null } },
});

const orderWrite = () => ({
  op: "order",
  qid: "O-1",
  clientId: "o1",
  createdAt: 3000,
  attempts: 0,
  local: true,
  args: { payload: { customer_id: null, customer_name: "عميل 1", items: [{ product_name: "صنف 1", qty: 2, price: 30 }] } },
});

const invoiceDeleteWrite = () => ({
  op: "invoice_delete",
  qid: "D-1",
  clientId: "d1",
  createdAt: 4000,
  attempts: 0,
  local: true,
  args: { id: "inv1", stock: [] },
});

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
  store[`owrites-v1:${UID}`] = JSON.stringify([productWrite(1), productWrite(2), partyWrite(1), orderWrite(), invoiceDeleteWrite()]);
  mirrors["products"] = [];
  mirrors["customers"] = [];
  mirrors["orders"] = [];
});

describe("ترحيل المرحلة ١: من الطابور لقاعدة الجهاز", () => {
  it("الأربعة بيتطبقوا، واللي مش في المرحلة بيفضل، والأرقام زي ما هي", async () => {
    const { migrateLocalQueueToDevice } = await import("./queue-migrate");
    const { readWrites } = await import("./write-queue");
    const before = readWrites(UID).length;
    const r = await migrateLocalQueueToDevice(UID);
    const after = readWrites(UID);
    // eslint-disable-next-line no-console
    console.log(
      `MIGRATE before=${before} applied=${r.applied} kept=${r.kept} queueAfter=${after.length} products=${(mirrors["products"] as unknown[]).length} customers=${(mirrors["customers"] as unknown[]).length} orders=${(mirrors["orders"] as unknown[]).length}`,
    );
    expect(r.applied).toBe(4);
    expect(after.map((w) => w.op)).toEqual(["invoice_delete"]);
    expect((mirrors["products"] as unknown[]).length).toBe(2);
    expect((mirrors["customers"] as unknown[]).length).toBe(1);
    expect((mirrors["orders"] as unknown[]).length).toBe(1);
    expect(r.failed).toEqual([]);
  }, 20_000);

  it("التطبيق مرتين ما بيعملش صفوف مكررة", async () => {
    const { migrateLocalQueueToDevice } = await import("./queue-migrate");
    await migrateLocalQueueToDevice(UID);
    store[`owrites-v1:${UID}`] = JSON.stringify([productWrite(1)]);
    await migrateLocalQueueToDevice(UID);
    // eslint-disable-next-line no-console
    console.log(`MIGRATE2 products=${(mirrors["products"] as unknown[]).length}`);
    expect((mirrors["products"] as unknown[]).length).toBe(2);
  });

  it("لو الكتابة فشلت العملية تفضل في الطابور ومفيش حاجة تضيع", async () => {
    const cache = await import("@/lib/offline-cache");
    (cache.writeOfflineEntry as unknown as { mockRejectedValueOnce: (e: Error) => void }).mockRejectedValueOnce(new Error("disk full"));
    const { migrateLocalQueueToDevice } = await import("./queue-migrate");
    const r = await migrateLocalQueueToDevice(UID);
    // eslint-disable-next-line no-console
    console.log(`MIGRATE3 applied=${r.applied} kept=${r.kept} failed=${r.failed.length}`);
    expect(r.failed.length).toBe(1);
    expect(r.applied).toBe(3);
  });
});

describe("الترحيل قابل للتراجع", () => {
  it("التراجع بيرجّع الطابور زي ما كان بالحرف", async () => {
    const { migrateLocalQueueToDevice, migratedWrites, rollbackLocalQueueMigration } = await import("./queue-migrate");
    const { readWrites } = await import("./write-queue");
    const before = readWrites(UID).map((w) => w.qid).sort();
    await migrateLocalQueueToDevice(UID);
    expect(migratedWrites(UID)).toHaveLength(4);
    const back = rollbackLocalQueueMigration(UID);
    const after = readWrites(UID).map((w) => w.qid).sort();
    // eslint-disable-next-line no-console
    console.log(`ROLLBACK restored=${back} queue=${after.length}`);
    expect(back).toBe(4);
    expect(after).toEqual(before);
  });
});
