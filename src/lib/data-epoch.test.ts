import { beforeEach, describe, expect, it } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import {
  copyIsFromAnotherEpoch,
  copyWasStaleAtStart,
  hydrateOfflineCache,
  offlineStorageKey,
  serializeSnapshot,
  storedDataEpoch,
} from "./offline-cache";

const qc = () => {
  const seen: unknown[] = [];
  return {
    seen,
    client: {
      /**
       * ٣١ ديسمبر ٢٠٢٦: `hydrateEntry` بيسأل `getQueryData` الأول قبل ما يكتب (ما يبدّلش نسخة
       * الشاشة بنسخة أقدم من الجهاز)، والمحاكاة كانت ناقصاها فبترمي. كاش فاضي = مفيش حاجة معروضة.
       */
      getQueryData: (_key: unknown) => undefined,
      setQueryData: (key: unknown, data: unknown) => void seen.push([key, data]),
    } as unknown as QueryClient,
  };
};

/** The copy a phone saved: written before the app could tell one epoch from another. */
const saveCopy = () =>
  localStorage.setItem(
    offlineStorageKey("u1"),
    serializeSnapshot({ products: { data: [1], savedAt: 1700000000000 } } as never),
  );

/** A start that records the epoch without painting anything (the device had no copy yet). */
const stampDevice = (epoch: string) => hydrateOfflineCache(qc().client, "u1", epoch);

describe("a copy written against data the company no longer has", () => {
  beforeEach(() => localStorage.clear());

  it("is stamped on the way in, and thrown away when the epoch moves", async () => {
    await stampDevice("2026-12-01T00:00:00Z");
    saveCopy();
    const first = qc();
    await hydrateOfflineCache(first.client, "u1", "2026-12-01T00:00:00Z");
    expect(first.seen).toHaveLength(1);
    expect(storedDataEpoch("u1")).toBe("2026-12-01T00:00:00Z");

    // The import ran: the company is on different data now.
    expect(copyIsFromAnotherEpoch("u1", "2026-12-06T00:00:00Z")).toBe(true);

    const second = qc();
    await hydrateOfflineCache(second.client, "u1", "2026-12-06T00:00:00Z");
    // Nothing was painted from it as current, but the rows stay on the device: a phone that lost
    // its copy had no suppliers and no invoices at all and asked for a 10,695-invoice download.
    expect(second.seen).toHaveLength(0);
    expect(localStorage.getItem(offlineStorageKey("u1"))).not.toBeNull();
    expect(copyWasStaleAtStart()).toBe(true);
  });

  it("is thrown away when it carries no stamp at all, if the epoch can be read", async () => {
    saveCopy();
    expect(storedDataEpoch("u1")).toBeNull();

    const seen = qc();
    await hydrateOfflineCache(seen.client, "u1", "2026-12-06T00:00:00Z");

    expect(seen.seen).toHaveLength(0);
    // still there, marked stale, and no figure may be printed from it
    expect(localStorage.getItem(offlineStorageKey("u1"))).not.toBeNull();
    expect(copyWasStaleAtStart()).toBe(true);
    // and the device now records which epoch it is on
    expect(storedDataEpoch("u1")).toBe("2026-12-06T00:00:00Z");
  });

  it("keeps the copy the session writes after that, on the next start", async () => {
    saveCopy();
    await hydrateOfflineCache(qc().client, "u1", "2026-12-06T00:00:00Z");
    // the session refetches and mirrors what the server answered
    saveCopy();
    const next = qc();
    await hydrateOfflineCache(next.client, "u1", "2026-12-06T00:00:00Z");
    expect(next.seen).toHaveLength(1);
  });

  it("keeps the copy when the epoch cannot be read (no connection)", async () => {
    await stampDevice("2026-12-01T00:00:00Z");
    saveCopy();
    const offline = qc();
    await hydrateOfflineCache(offline.client, "u1", null);
    expect(offline.seen).toHaveLength(1);
  });
});
