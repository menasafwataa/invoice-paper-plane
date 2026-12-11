import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  hydrateOfflineCache,
  isNotLoaded,
  lastLiveAtSnapshot,
  markOfflineStale,
  offlineLastUserStorageKey,
  offlineStorageKey,
  persistOfflineCache,
  readOfflineEntry,
  serializeSnapshot,
  withOfflineFallback,
} from "./offline-cache";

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

  it("never trusts a copy a change has already outrun, even one written a second ago", async () => {
    const savedAt = Date.now();
    const balance = { rows: [{ party_type: "customer", party_id: "c1", balance: 400 }], withOpening: true };
    localStorage.setItem(
      offlineStorageKey(USER),
      serializeSnapshot({ party_balances: { data: balance, savedAt } }),
    );
    const first = new QueryClient();
    await hydrateOfflineCache(first, USER);
    expect(first.getQueryState(["party_balances"])?.dataUpdatedAt).toBe(savedAt);

    // A receipt was taken: the copy on the device is now the balance from before it.
    await markOfflineStale(["party_balances"], USER);

    // The next start still opens the list from the device - a phone with no link needs a number -
    // but that number is never shown as if it were current.
    const second = new QueryClient();
    await hydrateOfflineCache(second, USER);
    const state = second.getQueryState(["party_balances"]);
    expect(state?.data).toEqual(balance);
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
