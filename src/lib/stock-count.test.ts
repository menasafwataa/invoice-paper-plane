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

vi.mock("@/lib/offline-cache", () => ({
  isOfflineNow: () => offline,
  flushOfflineCache: async (_qc: unknown, uid: string) => {
    flushed.push(uid);
  },
}));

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
