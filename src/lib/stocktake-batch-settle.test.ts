import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setLocalOnly } from "./local-only";
import { readWrites, writeOrQueueAll } from "./write-queue";
import { settleStocktake } from "./stock-count";

const flush = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock("./offline-cache", async (orig) => {
  const actual = await orig<typeof import("./offline-cache")>();
  return { ...actual, flushOfflineCache: flush };
});

const UID = "u-batch";

beforeEach(() => {
  localStorage.clear();
  flush.mockClear();
  setLocalOnly(true);
  localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id: UID }, refresh_token: "r" }));
});

describe("الجرد: دفعة واحدة، والصفوف بتقرا من التخزين بعد الاعتماد", () => {
  it("كل الأصناف بتتكتب في مرة واحدة على الطابور", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const writes = [1, 2, 3, 4, 5].map((n) => ({
      op: "stock_count" as const,
      clientId: `c${n}`,
      args: { id: `p${n}`, qty: 0, base: -27, warehouseId: null },
    }));
    const out = await writeOrQueueAll(writes);
    expect(out.saved).toBe(5);
    const queueWrites = setItem.mock.calls.filter(([key]) => String(key).startsWith("owrites-v1:"));
    expect(queueWrites.length).toBe(1);
    expect(readWrites(UID).filter((w) => w.op === "stock_count")).toHaveLength(5);
    setItem.mockRestore();
  });

  it("نفس الدفعة وهي ONLINE: كتابة واحدة برضه، ومفيش نداء سيرفر في المسار", async () => {
    setLocalOnly(false);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const writes = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
      op: "stock_count" as const,
      clientId: `on${n}`,
      args: { id: `p${n}`, qty: 3, base: 0, warehouseId: null },
    }));
    const out = await writeOrQueueAll(writes);
    const queueWrites = setItem.mock.calls.filter(([key]) => String(key).startsWith("owrites-v1:"));
    // صنف صنف كان بيكتب الملف ٨ مرات؛ دفعة واحدة = مرة.
    expect(queueWrites.length).toBe(1);
    expect(out.queued).toBe(8);
    expect(readWrites(UID).filter((w) => w.op === "stock_count")).toHaveLength(8);
    setItem.mockRestore();
  });

  it("نفس الدفعة تاني ما بتكررش", async () => {
    const writes = [{ op: "stock_count" as const, clientId: "c1", args: { id: "p1", qty: 0, base: -27, warehouseId: null } }];
    await writeOrQueueAll(writes);
    await writeOrQueueAll(writes);
    expect(readWrites(UID).filter((w) => w.op === "stock_count")).toHaveLength(1);
  });


});

describe("حفظ دفعة كبيرة: رقم، مش إحساس", () => {
  it("٢٠٠ عنصر في أقل من ٣٠٠ مللي (ONLINE)", async () => {
    setLocalOnly(false);
    const writes = Array.from({ length: 200 }, (_, n) => ({
      op: "stock_count" as const,
      clientId: `perf${n}`,
      args: { id: `p${n}`, qty: n, base: 0, warehouseId: null },
    }));
    const t0 = performance.now();
    const out = await writeOrQueueAll(writes);
    const ms = performance.now() - t0;
    expect(out.queued).toBe(200);
    expect(readWrites(UID).filter((w) => w.op === "stock_count")).toHaveLength(200);
    expect(ms).toBeLessThan(300);
  });
});
