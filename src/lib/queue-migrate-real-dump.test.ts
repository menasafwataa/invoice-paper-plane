import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

/**
 * **ترحيل المرحلة ١ على بيانات جهاز حقيقية** (٢٤ ديسمبر ٢٠٢٦): الدامب اللي المراجع سحبه من
 * `localStorage` بعد جرد (فيه عملية صنف في `owrites-v1` وفاتورة في الطابور). الهدف: الطابور ينزل،
 * والأرقام ما تتغيّرش.
 */
const store: Record<string, string> = {};
const mirrors: Record<string, unknown[]> = {};

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async (key: string) => mirrors[key]),
    writeOfflineEntry: vi.fn(async (_uid: string, key: string, entry: { data: unknown }) => {
      mirrors[key] = entry.data as unknown[];
    }),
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

const dump = JSON.parse(readFileSync("/downloads/ls-dump-3786bb32.json", "utf8")) as {
  keys: Array<{ key: string; parsed: unknown }>;
};

describe("ترحيل على دامب جهاز حقيقي", () => {
  it("الصنف اللي في الطابور بينزل قاعدة الجهاز، والطابور بيفضل زي ما هو للباقي", async () => {
    for (const k of Object.keys(store)) delete store[k];
    for (const k of Object.keys(mirrors)) delete mirrors[k];
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
      key: (i: number) => Object.keys(store)[i] ?? null,
      get length() {
        return Object.keys(store).length;
      },
      clear: () => {
        for (const k of Object.keys(store)) delete store[k];
      },
    });
    for (const row of dump.keys) store[row.key] = JSON.stringify(row.parsed);
    mirrors["products"] = [];

    const { migrateLocalQueueToDevice } = await import("./queue-migrate");
    const { readWrites } = await import("./write-queue");
    const uid = "local-my0v19zx-msyzy3";
    const before = readWrites(uid);
    const r = await migrateLocalQueueToDevice(uid);
    const after = readWrites(uid);
    // eslint-disable-next-line no-console
    console.log(
      `DUMP opsBefore=${before.length} applied=${r.applied} kept=${r.kept} opsAfter=${after.length} products=${(mirrors["products"] as unknown[]).length} failed=${r.failed.length}`,
    );
    expect(before.length).toBeGreaterThan(0);
    expect(after.length).toBe(before.length - r.applied);
    expect(r.failed).toEqual([]);
  }, 20_000);
});
