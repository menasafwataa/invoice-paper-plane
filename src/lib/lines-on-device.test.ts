import { describe, expect, it, vi } from "vitest";

/**
 * The phone's lines live in two places: the downloader's own copy and the year of them the reports
 * read offline. A phone that already held the year was told it held nothing, and the backup screen
 * called its copy short - the most important path in the app waiting for a connection it did not
 * need.
 */

const mirror = {
  rows: [
    { id: "i1", invoice_items: [{ id: "l1" }, { id: "l2" }] },
    { id: "i2", invoice_items: [{ id: "l3" }] },
  ],
  fromIso: "2025-12-14T00:00:00.000Z",
  savedAt: 1,
};

let downloaded: unknown[] | undefined;

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => downloaded),
    writeOfflineEntry: vi.fn(async () => undefined),
    readLinesMirror: vi.fn(async () => mirror),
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
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u-1" }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => ({}) } }));

import { linesOnDevice } from "./lines-sync";

describe("how many lines the phone holds", () => {
  it("counts the reports mirror when the downloader's own copy is empty", async () => {
    downloaded = undefined;
    expect(await linesOnDevice()).toEqual({ rows: 3, invoices: 2 });
  });

  it("prefers the downloader's copy when it has rows", async () => {
    downloaded = [{ id: "l1", invoice_id: "i1" }];
    expect(await linesOnDevice()).toEqual({ rows: 1, invoices: 1 });
  });
});
