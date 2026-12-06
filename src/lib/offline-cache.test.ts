import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  clearOfflineCache,
  hydrateOfflineCache,
  isNotLoaded,
  lastLiveAtSnapshot,
  markServedFromDevice,
  offlineLastUserStorageKey,
  offlineStorageKey,
  persistOfflineCache,
  readOfflineEntry,
  serializeSnapshot,
  servedCopiesSnapshot,
  withOfflineFallback,
} from "./offline-cache";

const USER = "u-1";

describe("offline mirror freshness", () => {
  beforeEach(() => localStorage.clear());

  it("drops the saved copy and the stale marker when the account is wiped", async () => {
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ invoices: { data: [{ id: "a" }], savedAt: Date.now() } }),
    );
    // A screen is showing the device copy right now, so the stale banner is up.
    markServedFromDevice("invoices", Date.now());
    expect(servedCopiesSnapshot()).toHaveLength(1);

    await clearOfflineCache(USER);

    // The next read cannot answer with pre-wipe rows: there is nothing saved to answer with.
    expect(localStorage.getItem(offlineStorageKey(USER))).toBeNull();
    expect(await readOfflineEntry("invoices", USER)).toBeUndefined();
    expect(servedCopiesSnapshot()).toEqual([]);
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, USER);
    expect(qc.getQueryState(["invoices"])).toBeUndefined();
  });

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

describe("a list the device has nothing for", () => {
  const USER = "u-2";
  const setOnline = (v: boolean) =>
    Object.defineProperty(navigator, "onLine", { value: v, configurable: true });

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(offlineLastUserStorageKey(), USER);
    setOnline(false);
  });
  afterEach(() => setOnline(true));

  it("comes back empty and says it was never loaded", async () => {
    const out = await withOfflineFallback(
      "payments",
      async () => {
        throw new Error("no network");
      },
      [] as unknown[],
    );
    expect(out).toEqual([]);
    expect(isNotLoaded("payments")).toBe(true);
  });

  it("is not written to the mirror as if it were the real list", async () => {
    const qc = new QueryClient();
    const out = await withOfflineFallback(
      "products",
      async () => {
        throw new Error("no network");
      },
      [] as unknown[],
    );
    expect(out).toEqual([]);
    qc.setQueryData(["products"], []);
    const stop = persistOfflineCache(qc, USER);
    await new Promise((r) => setTimeout(r, 900)); // the mirror save is debounced by 600ms
    stop();
    // Nothing saved, so the next start says the list is not downloaded instead of "no products".
    expect(await readOfflineEntry<unknown[]>("products", USER)).toBeUndefined();
    expect(isNotLoaded("products")).toBe(true);
  });

  it("stops saying so once a saved copy answers", async () => {
    await withOfflineFallback(
      "expenses",
      async () => {
        throw new Error("no network");
      },
      [] as unknown[],
    );
    expect(isNotLoaded("expenses")).toBe(true);
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ expenses: { data: [{ id: "e1" }], savedAt: Date.now() } }),
    );

    const out = await withOfflineFallback(
      "expenses",
      async () => {
        throw new Error("no network");
      },
      [] as unknown[],
    );
    expect(out).toEqual([{ id: "e1" }]);
    expect(isNotLoaded("expenses")).toBe(false);
  });

  it("stops saying so when the server answers, and records the time", async () => {
    await withOfflineFallback(
      "visits",
      async () => {
        throw new Error("no network");
      },
      [] as unknown[],
    );
    expect(isNotLoaded("visits")).toBe(true);

    setOnline(true);
    const out = await withOfflineFallback("visits", async () => [{ id: "v1" }], [] as unknown[]);
    expect(out).toEqual([{ id: "v1" }]);
    expect(isNotLoaded("visits")).toBe(false);
    expect(lastLiveAtSnapshot()).toBeGreaterThan(0);
  });
});
