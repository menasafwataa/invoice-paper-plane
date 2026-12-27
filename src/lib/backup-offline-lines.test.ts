import { Blob as NodeBlob } from "node:buffer";
globalThis.Blob = NodeBlob as unknown as typeof Blob;
class NodeFile extends NodeBlob {
  name: string;
  lastModified = Date.now();
  constructor(parts: BlobPart[], name: string, opts?: BlobPropertyBag) {
    super(parts as ConstructorParameters<typeof NodeBlob>[0], opts);
    this.name = name;
  }
}
globalThis.File = NodeFile as unknown as typeof File;
import { describe, expect, it, vi } from "vitest";

/**
 * A backup taken in the street has to be the whole book.
 *
 * The lines were already on the phone - the year of them the reports read offline - but the screen
 * said «نزّل البنود الأول» and called the copy short, which made the most important path in the app
 * wait for a connection. The file now carries the lines from the phone's mirror and says so.
 */

const mirrorRows = [
  {
    id: "i1",
    number: "CS-1",
    total: 1500,
    invoice_items: [
      { id: "l1", product_name: "صنف 1", qty: 15, price: 100, total: 1500 },
      { id: "l2", product_name: "صنف 2", qty: 3, price: 50, total: 150 },
    ],
  },
];

const savedAt = Date.parse("2026-12-13T21:00:00.000Z");

vi.mock("@/integrations/supabase/client", () => {
  // No connection at all: every read comes back the way a dead network answers - an error, not a
  // hanging promise - which is what sends the backup to the phone's own copy.
  const failed = { data: null, error: { message: "network request failed" } };
  const query = {
    select: () => query,
    order: () => query,
    range: () => query,
    limit: () => query,
    maybeSingle: () => Promise.resolve(failed),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(failed).then(ok),
  };
  return { supabase: { from: () => query } };
});

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    // النسخة بتقرا بمعرّف المستخدم (٣٠٢): من غيره بتطلع فاضية.
    lastUserId: vi.fn(async () => "u1"),
    readOfflineEntry: vi.fn(async (key: string) =>
      key === "invoices" ? [{ id: "i1", number: "CS-1", total: 1500 }] : undefined,
    ),
    readLinesMirror: vi.fn(async () => ({ rows: mirrorRows, fromIso: "2025-12-14T00:00:00.000Z", savedAt })),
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

import { buildBackup, buildDeviceBackup, readBackupFile } from "./backup";

describe("a backup taken with no connection", () => {
  it("holds the lines the phone already has, and says where they came from", async () => {
    const backup = await buildBackup();
    const lines = backup["invoice_items"] as unknown[];
    expect(lines.length).toBe(2);
    const meta = backup["_meta"] as { lines: { source: string; at: string | null; rows: number } };
    expect(meta.lines.source).toBe("device");
    expect(meta.lines.at).toBe("2026-12-13T21:00:00.000Z");
    expect(meta.lines.rows).toBe(2);
    expect(readBackupFile).toBeTypeOf("function");
  });

  it("says the same thing in the copy the phone takes on its own", async () => {
    const device = await buildDeviceBackup();
    const meta = device["_meta"] as { lines: { source: string; at: string | null; rows: number } };
    expect(meta.lines).toEqual({ source: "device", at: "2026-12-13T21:00:00.000Z", rows: 2 });
  });
});
