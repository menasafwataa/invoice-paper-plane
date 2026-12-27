import { describe, expect, it, vi } from "vitest";

/**
 * **سجل حركات المخزون في مفتاح واحد على الجهاز** (٢٢ ديسمبر ٢٠٢٦).
 *
 * السجل كان بيتحفظ لكل صنف لوحده (`stock_movements:<id>`) وقت ما شاشته تتفتح، والنسخة الاحتياطية
 * بتقرا المفتاح العام `stock_movements` — اللي عمره ما اتكتب. فالجدول في `missing` على كل جهاز،
 * و`complete` مستحيل، والنسخة اليومية ما بتحفظش ملف، والسجل مش موجود أوفلاين.
 */

const store = new Map<string, unknown>();
const writes: Array<{ key: string; data: unknown }> = [];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => store.get(key)),
    writeOfflineEntry: vi.fn(async (_u: string, key: string, entry: { data: unknown }) => {
      store.set(key, entry.data);
      writes.push({ key, data: entry.data });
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
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));

import { clearPendingStockLog, rememberPendingStockMovement, rememberStockLog, STOCK_LOG_CAP } from "./stock-log-mirror";

const row = (id: string, created_at: string) => ({ id, created_at, delta: 1, product_id: "p1" });

describe("سجل الحركات على الجهاز", () => {
  it("الصفوف اللي السيرفر رجّعها بتتجمّع في المفتاح العام، والأحدث الأول", async () => {
    store.clear();
    writes.length = 0;
    await rememberStockLog([row("m1", "2026-12-01T10:00:00Z"), row("m2", "2026-12-03T10:00:00Z")]);
    const saved = store.get("stock_movements") as Array<{ id: string }>;
    expect(saved.map((r) => r.id)).toEqual(["m2", "m1"]);
  });

  it("قراءة صنف تاني بتضيف مش بتمسح، ونفس الحركة ما بتتكررش", async () => {
    store.clear();
    writes.length = 0;
    await rememberStockLog([row("m1", "2026-12-01T10:00:00Z")]);
    await rememberStockLog([row("m1", "2026-12-01T10:00:00Z"), row("m3", "2026-12-02T10:00:00Z")]);
    const saved = store.get("stock_movements") as Array<{ id: string }>;
    expect(saved.map((r) => r.id)).toEqual(["m3", "m1"]);
  });

  it("السجل ليه سقف، وبيقصّ الأقدم مش الأحدث", async () => {
    store.clear();
    writes.length = 0;
    const many = Array.from({ length: STOCK_LOG_CAP + 10 }, (_, i) =>
      row(`m${i}`, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()),
    );
    await rememberStockLog(many);
    const saved = store.get("stock_movements") as Array<{ id: string }>;
    expect(saved).toHaveLength(STOCK_LOG_CAP);
    expect(saved[0]?.id).toBe(`m${STOCK_LOG_CAP + 9}`);
  });

  it("صف من غير id ما بيتكتبش: السجل ما بيشيلش صف مش معروف", async () => {
    store.clear();
    writes.length = 0;
    await rememberStockLog([{ created_at: "2026-12-01T10:00:00Z" } as never]);
    expect(writes).toHaveLength(0);
  });
});

describe("الحركة اللي على الجهاز والنت واقع", () => {
  it("بتدخل السجل فورًا بعلامة pending، والعلامة بتتشال لما ترفع", async () => {
    store.clear();
    writes.length = 0;
    await rememberPendingStockMovement({ delta: 5, product_id: "p1" } as never, "q-1");
    const before = store.get("stock_movements") as Array<{ id: string; pending?: boolean }>;
    expect(before).toHaveLength(1);
    expect(before[0]).toMatchObject({ id: "q-1", pending: true });
    await clearPendingStockLog("q-1");
    const after = store.get("stock_movements") as Array<{ id: string; pending?: boolean }>;
    expect(after).toHaveLength(1);
    expect(after[0]?.pending).toBeUndefined();
  });

  it("الحركة المعلّقة ما بتمسحش اللي اتأكد قبله", async () => {
    store.clear();
    writes.length = 0;
    await rememberStockLog([row("m1", "2026-12-01T10:00:00Z")]);
    await rememberPendingStockMovement({ delta: 2 } as never, "q-2");
    const saved = store.get("stock_movements") as Array<{ id: string; pending?: boolean }>;
    expect(saved.map((r) => r.id).sort()).toEqual(["m1", "q-2"]);
  });
});
