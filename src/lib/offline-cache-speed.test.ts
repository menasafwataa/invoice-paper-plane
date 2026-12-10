import { beforeEach, describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import {
  hydrateOfflineCache,
  readOfflineEntry,
  resetOfflineCacheForTests,
  offlineStorageKey,
  persistOfflineCache,
  serializeSnapshot,
  withOfflineFallback,
} from "./offline-cache";

/**
 * What a move between screens costs when the app answers from the device.
 *
 * These are the costs the app was paying on his account: the copy on the device is 5.7 MB, every
 * list a screen asked for parsed the whole of it, and the copy was rewritten whole after every
 * visit. Both are measured here by counting the work, not by timing it.
 */

const setOnline = (v: boolean) =>
  Object.defineProperty(navigator, "onLine", { value: v, configurable: true });

/** A copy big enough to tell apart from the small JSON the app parses everywhere. */
function bigList(n = 3000) {
  return Array.from({ length: n }, (_, i) => ({
    id: `11111111-2222-3333-4444-${String(i).padStart(12, "0")}`,
    number: `${10000 + i}`,
    party_name: `عميل رقم ${i} للاختبار التجاري`,
    invoice_type: "cash_sale",
    total: 1000 + i,
    paid_amount: 0,
    created_at: "2025-06-01T10:00:00.000Z",
  }));
}

function countBigParses() {
  const real = JSON.parse;
  const counts = { big: 0 };
  (JSON as unknown as { parse: unknown }).parse = (text: string, reviver?: unknown) => {
    if (typeof text === "string" && text.length > 200_000) counts.big += 1;
    return (real as unknown as (a: string, b?: unknown) => unknown)(text, reviver);
  };
  return {
    counts,
    stop: () => {
      (JSON as unknown as { parse: unknown }).parse = real;
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  resetOfflineCacheForTests();
  setOnline(false);
  // The link-down latch is process-wide; coming back online clears it.
  window.dispatchEvent(new Event("online"));
});

describe("a move between screens while offline", () => {
  it("parses the copy on the device once, not once per list", async () => {
    const user = "u-once";
    const invoices = bigList();
    localStorage.setItem(
      offlineStorageKey(user),
      serializeSnapshot({
        invoices: { data: invoices, savedAt: Date.now() },
        products: { data: [{ id: "p" }], savedAt: Date.now() },
        customers: { data: [{ id: "c" }], savedAt: Date.now() },
        settings: { data: { id: "s" }, savedAt: Date.now() },
        cheques: { data: [], savedAt: Date.now() },
      } as never),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, user); // the copy is parsed once, at start

    const probe = countBigParses();
    try {
      for (const key of ["invoices", "products", "customers", "settings", "cheques"]) {
        await withOfflineFallback(key as never, async () => {
          throw new Error("no network");
        }, [] as unknown[]);
      }
    } finally {
      probe.stop();
    }
    expect(probe.counts.big).toBe(0);
  });

  it("does not rewrite the copy when the screen only read what was already saved", async () => {
    const user = "u-nowrite";
    const invoices = bigList();
    localStorage.setItem(
      offlineStorageKey(user),
      serializeSnapshot({
        invoices: { data: invoices, savedAt: 1700000000000 },
        products: { data: [{ id: "p" }], savedAt: 1700000000000 },
      } as never),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, user);
    const before = localStorage.getItem(offlineStorageKey(user));

    for (const key of ["invoices", "products"]) {
      await withOfflineFallback(key as never, async () => {
        throw new Error("no network");
      }, [] as unknown[]);
    }
    const stop = persistOfflineCache(qc, user);
    await new Promise((r) => setTimeout(r, 900));
    stop();

    expect(localStorage.getItem(offlineStorageKey(user))).toBe(before);
  });

  it("saves the list that changed, and moves the copy onto one record per list", async () => {
    const user = "u-changed";
    localStorage.setItem(
      offlineStorageKey(user),
      serializeSnapshot({
        products: { data: [{ id: "old" }], savedAt: 1700000000000 },
        customers: { data: [{ id: "c1" }], savedAt: 1700000000000 },
      } as never),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, user);
    qc.setQueryData(["products"], [{ id: "new" }]);
    const stop = persistOfflineCache(qc, user);
    await new Promise((r) => setTimeout(r, 900));
    stop();

    expect(await readOfflineEntry("products", user)).toEqual([{ id: "new" }]);
    // The list that did not change is still there, from the record it already had.
    expect(await readOfflineEntry("customers", user)).toEqual([{ id: "c1" }]);
    // The old single record is gone: the copy is per list from now on.
    expect(localStorage.getItem(offlineStorageKey(user))).toBeNull();
  });

  it("reads a copy saved before the change, then keeps it per list", async () => {
    const user = "u-migrate";
    localStorage.setItem(
      offlineStorageKey(user),
      serializeSnapshot({
        products: { data: [{ id: "p1" }], savedAt: 1700000000000 },
        payments: { data: [{ id: "pay1" }], savedAt: 1700000000000 },
      } as never),
    );
    const qc = new QueryClient();
    await hydrateOfflineCache(qc, user); // the old single record is what it finds
    expect(qc.getQueryData(["products"])).toEqual([{ id: "p1" }]);
    expect(qc.getQueryData(["payments"])).toEqual([{ id: "pay1" }]);

    qc.setQueryData(["payments"], [{ id: "pay2" }]);
    const stop = persistOfflineCache(qc, user);
    await new Promise((r) => setTimeout(r, 900));
    stop();

    // Both lists survive the move: the one that changed and the one that did not.
    expect(await readOfflineEntry("products", user)).toEqual([{ id: "p1" }]);
    expect(await readOfflineEntry("payments", user)).toEqual([{ id: "pay2" }]);
  });
});

describe("a phone that says it is online with a dead link", () => {
  it("stops the other lists waiting the moment one of them gives up", async () => {
    setOnline(true);
    const started = Date.now();
    const first = withOfflineFallback(
      "products",
      () => new Promise<unknown>(() => {}),
      [] as unknown[],
      40, // the list's own deadline
    );
    const second = withOfflineFallback(
      "home_summary" as never,
      () => new Promise<never>(() => {}),
      {} as never,
      5000, // a figure that would otherwise sit for five seconds
    );
    await Promise.all([first, second]);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("gives every later screen under a second instead of its whole deadline", async () => {
    setOnline(true);
    await withOfflineFallback(
      "products",
      () => new Promise<unknown>(() => {}),
      [] as unknown[],
      40,
    );
    const started = Date.now();
    for (const key of ["invoices", "customers", "settings", "cheques"]) {
      const at = Date.now();
      await withOfflineFallback(
        key as never,
        () => new Promise<unknown>(() => {}),
        [] as unknown[],
        5000,
      );
      expect(Date.now() - at).toBeLessThan(1200);
    }
    expect(Date.now() - started).toBeLessThan(4800);
  });

  it("keeps asking the server when the failure was a refusal, not the link", async () => {
    setOnline(true);
    const refused = Object.assign(new Error("permission denied"), { code: "42501" });
    await expect(
      withOfflineFallback("products", async () => {
        throw refused;
      }),
    ).rejects.toBe(refused);

    const live = await withOfflineFallback("products", async () => [{ id: "live" }], [] as unknown[]);
    expect(live).toEqual([{ id: "live" }]);
  });
});
