import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ local: false, offline: false }));

vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => state.local }));
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    isOfflineNow: () => state.offline,
    flushOfflineCache: vi.fn(async () => undefined),
  };
  return {
    ...__m,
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

import { flushOfflineCache } from "@/lib/offline-cache";
import { settleStocktake } from "./stock-count";

describe("بعد اعتماد الجرد: مفيش قراءة تانية للقايمة كلها", () => {
  beforeEach(() => {
    state.local = false;
    state.offline = false;
    vi.mocked(flushOfflineCache).mockClear();
  });

  it("الوضع المحلي: ما بيعملش invalidate للـ٣٩٠ صنف", async () => {
    state.local = true;
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries");
    expect(await settleStocktake(qc, "u1")).toBe("saved");
    expect(spy).not.toHaveBeenCalled();
  });

  it("أوفلاين: بيكتب على الجهاز، ما بيعملش invalidate", async () => {
    state.offline = true;
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries");
    expect(await settleStocktake(qc, "u1")).toBe("saved");
    expect(spy).not.toHaveBeenCalled();
    expect(flushOfflineCache).toHaveBeenCalled();
  });

  it("أونلاين على سيرفر حقيقي: بيعيد القراءة زي الأول", async () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, "invalidateQueries").mockResolvedValue(undefined);
    expect(await settleStocktake(qc, "u1")).toBe("refetched");
    expect(spy).toHaveBeenCalled();
  });
});
