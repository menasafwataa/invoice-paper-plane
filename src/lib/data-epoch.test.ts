import { beforeEach, describe, expect, it } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import {
  copyIsFromAnotherEpoch,
  hydrateOfflineCache,
  offlineStorageKey,
  serializeSnapshot,
  setDataEpoch,
  storedDataEpoch,
} from "./offline-cache";

describe("a copy written against data the company no longer has", () => {
  beforeEach(() => localStorage.clear());

  const qc = () => {
    const seen: unknown[] = [];
    return {
      seen,
      client: { setQueryData: (key: unknown, data: unknown) => void seen.push([key, data]) } as unknown as QueryClient,
    };
  };

  it("is stamped on the way in, and thrown away when the epoch moves", async () => {
    localStorage.setItem(
      offlineStorageKey("u1"),
      serializeSnapshot({ products: { data: [1], savedAt: 1700000000000 } } as never),
    );

    const first = qc();
    setDataEpoch("2026-12-01T00:00:00Z");
    await hydrateOfflineCache(first.client, "u1", "2026-12-01T00:00:00Z");
    expect(first.seen).toHaveLength(1);
    expect(storedDataEpoch("u1")).toBe("2026-12-01T00:00:00Z");

    // The import ran: the company is on different data now.
    expect(copyIsFromAnotherEpoch("u1", "2026-12-06T00:00:00Z")).toBe(true);

    const second = qc();
    setDataEpoch("2026-12-06T00:00:00Z");
    await hydrateOfflineCache(second.client, "u1", "2026-12-06T00:00:00Z");
    // Nothing was painted from it, and it is gone from the device.
    expect(second.seen).toHaveLength(0);
    expect(localStorage.getItem(offlineStorageKey("u1"))).toBeNull();
  });

  it("keeps the copy when the epoch cannot be read (no connection)", async () => {
    localStorage.setItem(
      offlineStorageKey("u2"),
      serializeSnapshot({ products: { data: [1], savedAt: 1700000000000 } } as never),
    );
    setDataEpoch("2026-12-01T00:00:00Z");
    await hydrateOfflineCache(qc().client, "u2", "2026-12-01T00:00:00Z");
    const offline = qc();
    await hydrateOfflineCache(offline.client, "u2", null);
    expect(offline.seen).toHaveLength(1);
  });
});
