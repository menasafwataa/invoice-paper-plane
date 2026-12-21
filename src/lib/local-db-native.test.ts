// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildLocalDb, handleDbRequest, type DbRequest, type SnapshotForDb } from "./local-db";
import type { LocalDbClient } from "./local-db-client";
import type { DbDriver } from "./db-driver";
import { adoptNativeEngine } from "./local-db-native";

const snap: SnapshotForDb = {
  invoices: [
    {
      id: "inv1",
      number: "CS-1",
      invoice_type: "cash_sale",
      party_id: "c1",
      party_name: "عميل ١",
      total: 250,
      paid_amount: 250,
      created_at: "2026-03-04T09:00:00.000Z",
    },
  ] as unknown as NonNullable<SnapshotForDb["invoices"]>,
  invoice_items: [{ id: "l1", invoice_id: "inv1", product_id: "p1", qty: 2, price: 125, total: 250 }],
  customers: [{ id: "c1", kind: "customer", name: "عميل ١", opening_balance: 0 }] as unknown as NonNullable<
    SnapshotForDb["customers"]
  >,
  suppliers: [],
  products: [{ id: "p1", name: "صنف", qty: 7, sale_price: 125, cost_price: 90 }] as unknown as NonNullable<
    SnapshotForDb["products"]
  >,
  payments: [{ id: "pay1", party_id: "c1", party_type: "customer", amount: 100, paid_at: "2026-03-04T10:00:00.000Z" }] as unknown as NonNullable<
    SnapshotForDb["payments"]
  >,
};

async function referenceClient(): Promise<LocalDbClient> {
  const db = await buildLocalDb(snap);
  return {
    mode: "inline",
    async init() {
      return;
    },
    async request<T = unknown>(req: DbRequest) {
      const res = handleDbRequest(db, req);
      if (!res.ok) throw new Error(res.error);
      return res.value as T;
    },
  };
}

function fakeDriver(answer: (req: DbRequest) => unknown): DbDriver {
  return {
    kind: "native",
    async init() {
      return;
    },
    async close() {
      return;
    },
    async request<T = unknown>(req: DbRequest) {
      return answer(req) as T;
    },
  };
}

describe("المحرك الأصلي ما بياخدش مكان القديم غير لما يطابقه", () => {
  it("لو رد نفس الأرقام، بيتبني عليه والقراءات بتشتغل", async () => {
    const reference = await referenceClient();
    const refused: string[] = [];
    const native = await adoptNativeEngine({
      reference,
      snapshot: snap,
      load: async () => {
        const r = await referenceClient();
        return fakeDriver((req) => r.request(req));
      },
      onRefused: (reason) => refused.push(reason),
    });
    expect(native).not.toBeNull();
    expect(refused).toEqual([]);
    expect(await native!.request({ kind: "count" })).toBe(1);
    expect(await native!.request({ kind: "salesTotal" })).toBe(250);
  });

  it("لو رقم اختلف، بيرجع للقديم وبيقول السبب", async () => {
    const reference = await referenceClient();
    const reasons: string[] = [];
    const native = await adoptNativeEngine({
      reference,
      snapshot: snap,
      load: async () => fakeDriver((req) => (req.kind === "salesTotal" ? 999 : 0)),
      onRefused: (reason) => reasons.push(reason),
    });
    expect(native).toBeNull();
    expect(reasons).toEqual(["differ"]);
  });

  it("لو المحرك مش موجود، بيرجع للقديم من غير كسر", async () => {
    const reference = await referenceClient();
    const reasons: string[] = [];
    const native = await adoptNativeEngine({
      reference,
      snapshot: snap,
      load: async () => {
        throw new Error("no sqlite plugin");
      },
      onRefused: (reason) => reasons.push(reason),
    });
    expect(native).toBeNull();
    expect(reasons).toEqual(["load"]);
  });
});
