import { describe, expect, it, vi } from "vitest";

/**
 * The production case on 13 December: a backup restored onto a brand-new account wrote nothing at all,
 * because every row's id already belonged to the old account. The database answered «skipped: 3» and
 * the screen said «اتخطى ٣ سجل موجود بالفعل» over an empty program.
 *
 * Two answers, in this order: renumber the file and try once more, and only if that writes nothing
 * too, say out loud that nothing changed.
 */
let accountHasData = false;
let writes: number[] = [0];
let calls = 0;
const sentIds: string[][] = [];

vi.mock("@/lib/offline-cache", () => ({
  readOfflineEntry: vi.fn(async () => undefined),
  readLinesMirror: vi.fn(async () => undefined),
}));

vi.mock("@/lib/backup.functions", () => ({
  listLegacyBackups: vi.fn(async () => []),
  loadLegacyBackup: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const client = {
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      if (fn === "ensure_my_company") return { data: "c1", error: null };
      if (fn === "restore_backup_v2") {
        const wrote = writes[Math.min(calls, writes.length - 1)] ?? 0;
        calls += 1;
        const data = (args as { p_data?: Record<string, unknown> } | undefined)?.p_data ?? {};
        sentIds.push(((data["customers"] as Array<{ id?: string }> | undefined) ?? []).map((r) => String(r.id ?? "")));
        return { data: { total: wrote, skipped: { customers: wrote === 0 ? 2 : 0 } }, error: null };
      }
      if (fn === "restore_extra_v2") return { data: { applied_total: 0, lost: {}, reasons: {}, errors: {} }, error: null };
      return { data: null, error: null };
    },
    from: (t: string) => ({
      select: () => ({
        order: () => ({
          range: async () => ({
            data: accountHasData && t === "customers" ? [{ id: "c-existing", name: "عميل موجود" }] : [],
            error: null,
          }),
        }),
      }),
    }),
  };
  return { supabase: client };
});

import { restoreBackup, restoreFailureReason } from "./backup";

const FILE = {
  _meta: { version: 4 },
  customers: [
    { id: "11111111-1111-1111-1111-111111111111", name: "عميل ١" },
    { id: "22222222-2222-2222-2222-222222222222", name: "عميل ٢" },
  ],
};

function reset(hasData: boolean, seq: number[]) {
  accountHasData = hasData;
  writes = seq;
  calls = 0;
  sentIds.length = 0;
}

describe("a restore that writes nothing", () => {
  it("renumbers the file and restores it on the second try", async () => {
    reset(false, [0, 2]);
    const r = await restoreBackup(FILE);
    expect(r.restored).toBe(2);
    expect(calls).toBe(2);
    // The second attempt carried different ids from the first, and the file itself is untouched.
    expect(sentIds[1]).not.toEqual(sentIds[0]);
    expect(FILE.customers[0]?.id).toBe("11111111-1111-1111-1111-111111111111");
  });

  it("fails out loud when even the renumbered file writes nothing", async () => {
    reset(false, [0, 0]);
    await expect(restoreBackup(FILE)).rejects.toThrow(/restore wrote nothing/);
    expect(calls).toBe(2);
  });

  it("says nothing changed, and names the reason he can act on", async () => {
    reset(false, [0, 0]);
    const err = await restoreBackup(FILE).catch((e: unknown) => e);
    const said = restoreFailureReason(err);
    expect(said).toContain("مفيش حاجة اتغيرت");
    expect(said).not.toContain("سبب غير معروف");
  });

  it("stays quiet when the account already has work and the file is simply a second run", async () => {
    reset(true, [0]);
    const r = await restoreBackup(FILE);
    expect(r.restored).toBe(0);
    // No second attempt: nothing was renumbered, so a re-run cannot duplicate what is already there.
    expect(calls).toBe(1);
  });

  it("does not renumber a restore that worked first time", async () => {
    reset(false, [2]);
    const r = await restoreBackup(FILE);
    expect(r.restored).toBe(2);
    expect(calls).toBe(1);
  });
});
