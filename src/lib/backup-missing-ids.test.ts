import { describe, expect, it, vi } from "vitest";

/**
 * A restore inserts with `on conflict (id) do nothing`. The app's own export reads every table with
 * `select("*")`, so its files always carry ids; a file that does not (edited by hand, written by a
 * version that did not save ids, or cut short) would insert a fresh copy on every restore.
 *
 * Mena's rule (13 December 2026): refuse it only where it can actually hurt. On an empty account the
 * first restore is the only one, so the file goes through; on an account that already holds rows in
 * those tables, the restore stops before writing anything and names the tables and the counts.
 */
let accountHasRows = false;
/** What the account holds after a write, as the count query sees it. */
let applied = 0;
const rpcCalls: string[] = [];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => undefined),
    readLinesMirror: vi.fn(async () => undefined),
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

vi.mock("@/lib/backup.functions", () => ({
  listLegacyBackups: vi.fn(async () => []),
  loadLegacyBackup: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    rpc: async (fn: string) => {
      rpcCalls.push(fn);
      if (fn === "ensure_my_company") return { data: "c1", error: null };
      if (fn === "restore_backup_v2") {
        applied = 4;
        return { data: { total: 4, skipped: {} }, error: null };
      }
      if (fn === "restore_extra_v2") return { data: { applied_total: 0, lost: {}, reasons: {}, errors: {} }, error: null };
      return { data: null, error: null };
    },
    from: () => ({
      select: (_cols: string, opts?: { count?: string; head?: boolean }) =>
        opts?.head
          ? Promise.resolve({ count: accountHasRows ? 3 : applied, error: null })
          : {
              in: async (_col: string, ids: string[]) => ({
                data: applied > 0 ? ids.map((id) => ({ id })) : [],
                error: null,
              }),
              order: () => ({ range: async () => ({ data: [], error: null }) }),
            },
    }),
  };
  return { supabase: client };
});

const { restoreBackup, restoreFailureReason } = await import("./backup");

/** A file the way the app writes it: every row carries its id. */
function goodFile() {
  return {
    _meta: { exported_at: "2026-12-13T10:00:00.000Z", version: 4 },
    customers: [{ id: "11111111-1111-1111-1111-111111111111", name: "عميل أ" }],
    invoices: [{ id: "22222222-2222-2222-2222-222222222222", number: "1", total: 100 }],
    invoice_items: [{ id: "33333333-3333-3333-3333-333333333333", invoice_id: "22222222-2222-2222-2222-222222222222", qty: 1 }],
    payments: [{ id: "44444444-4444-4444-4444-444444444444", party_id: "11111111-1111-1111-1111-111111111111", amount: 100 }],
  };
}

/** The same file with the ids knocked out of the two tables the live proof duplicated. */
function fileWithoutIds() {
  const file = goodFile() as { invoice_items: Array<Record<string, unknown>>; payments: Array<Record<string, unknown>> };
  const strip = (rows: Array<Record<string, unknown>>) => rows.map(({ id: _id, ...rest }) => rest);
  return { ...file, invoice_items: strip(file.invoice_items), payments: strip(file.payments) };
}

describe("a file whose rows carry no ids", () => {
  it("goes through on an empty account: the first restore is the only one", async () => {
    accountHasRows = false;
    applied = 0;
    rpcCalls.length = 0;
    // فحص السندات ما بيشتغلش في التيست ده (مفيش سيرفر)؛ التيست عن المعرّفات الناقصة، فبندّي
    // قرار المستخدم «كمّل على مسؤوليتي» الصريح — نفس اللي الشاشة بتطلبه (٢٠ ديسمبر ٢٠٢٦).
    const result = await restoreBackup(fileWithoutIds(), undefined, { proceedWithoutVoucherCheck: true });
    expect(result.restored).toBeGreaterThan(0);
    expect(rpcCalls).toContain("restore_backup_v2");
  });

  it("stops before writing anything when the account already holds rows, and names them", async () => {
    accountHasRows = true;
    applied = 0;
    rpcCalls.length = 0;
    await expect(restoreBackup(fileWithoutIds())).rejects.toThrow(/الملف ناقص معرّفات/);
    // The sentence carries the table and the count, so he knows what to ask for.
    await expect(restoreBackup(fileWithoutIds())).rejects.toThrow(/invoice_items \(1\)/);
    await expect(restoreBackup(fileWithoutIds())).rejects.toThrow(/payments \(1\)/);
    // Nothing was written: the restore never reached the database.
    expect(rpcCalls.filter((c) => c.startsWith("restore_")).length).toBe(0);
  });

  it("shows that sentence to the user as it is, not as an unknown reason", async () => {
    accountHasRows = true;
    let caught: unknown;
    try {
      await restoreBackup(fileWithoutIds());
    } catch (e) {
      caught = e;
    }
    expect(restoreFailureReason(caught)).toMatch(/^الملف ناقص معرّفات/);
  });

  it("leaves a complete file alone, on an account with data and on an empty one", async () => {
    for (const hasRows of [true, false]) {
      accountHasRows = hasRows;
      applied = 0;
      rpcCalls.length = 0;
      const result = await restoreBackup(goodFile(), undefined, { proceedWithoutVoucherCheck: true });
      expect(result.restored).toBeGreaterThan(0);
      expect(rpcCalls).toContain("restore_backup_v2");
    }
  });
});
