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

vi.mock("@/lib/offline-cache", () => ({
  readOfflineEntry: vi.fn(async () => downloaded),
  writeOfflineEntry: vi.fn(async () => undefined),
  readLinesMirror: vi.fn(async () => mirror),
}));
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
