import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { hydrateOfflineCache, offlineStorageKey, persistOfflineCache, readOfflineEntry, serializeSnapshot } from "./offline-cache";

const USER = "u-1";

describe("offline mirror freshness", () => {
  beforeEach(() => localStorage.clear());

  it("hydrates the saved snapshot as old, so the screen refetches it", async () => {
    const savedAt = Date.now() - 5 * 60_000;
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: [{ id: "a" }], savedAt } }),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);

    const state = qc.getQueryState(["invoices"]);
    expect(state?.data).toEqual([{ id: "a" }]);
    // The saved time travels with the data: older than the app's 30s staleTime, so react-query
    // refetches on mount instead of showing the snapshot as if it were current.
    expect(state?.dataUpdatedAt).toBe(savedAt);
    expect(Date.now() - (state?.dataUpdatedAt ?? 0)).toBeGreaterThan(30_000);
  });

  it("keeps the entries of lists that are not loaded when it saves", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ payments: { data: [{ id: "p1" }], savedAt: 1 } }),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER); // the app hydrates at start; only products loads after it
    qc.setQueryData(["products"], [{ id: "prod" }]);

    const stop = persistOfflineCache(qc, USER);
    await new Promise((r) => setTimeout(r, 900)); // the mirror save is debounced by 600ms
    stop();
    expect(await readOfflineEntry<unknown[]>("payments", USER)).toEqual([{ id: "p1" }]);
    expect(await readOfflineEntry<unknown[]>("products", USER)).toEqual([{ id: "prod" }]);
  });
});
