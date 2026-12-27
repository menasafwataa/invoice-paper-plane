import { describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";

/**
 * One phone, two numbers: after a stocktake with no signal the stock screen said 95 and the products
 * screen said 100 - even after a reload, because the list was invalidated and the failed read kept
 * the device copy from before the count.
 */

let offline = true;
const invalidated: unknown[] = [];
const flushed: string[] = [];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    isOfflineNow: () => offline,
    flushOfflineCache: async (_qc: unknown, uid: string) => {
      flushed.push(uid);
    },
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

import { settleStocktake } from "./stock-count";

const qc = {
  invalidateQueries: async (arg: unknown) => {
    invalidated.push(arg);
  },
} as unknown as QueryClient;

describe("after a stocktake", () => {
  it("writes the device copy instead of refetching when there is no connection", async () => {
    offline = true;
    invalidated.length = 0;
    flushed.length = 0;
    expect(await settleStocktake(qc, "u-1")).toBe("saved");
    expect(invalidated).toEqual([]);
    expect(flushed).toEqual(["u-1"]);
  });

  it("refetches when there is a connection", async () => {
    offline = false;
    invalidated.length = 0;
    flushed.length = 0;
    expect(await settleStocktake(qc, "u-1")).toBe("refetched");
    expect(invalidated).toEqual([{ queryKey: ["products"] }]);
    expect(flushed).toEqual([]);
  });
});
