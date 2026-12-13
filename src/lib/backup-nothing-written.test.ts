import { describe, expect, it, vi } from "vitest";

/**
 * The production case on 13 December: a backup restored onto a brand-new account wrote nothing at all,
 * because every row's id already belonged to the old account. The database answered «skipped: 3» and
 * the screen said «اتخطى ٣ سجل موجود بالفعل» over an empty program. An empty account plus an empty
 * write is a failure and has to say so.
 */
let accountHasData = false;
let v2Wrote = 0;
let extraWrote = 0;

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
    rpc: async (fn: string) => {
      if (fn === "ensure_my_company") return { data: "c1", error: null };
      if (fn === "restore_backup_v2") return { data: { total: v2Wrote, skipped: { customers: v2Wrote === 0 ? 2 : 0 } }, error: null };
      if (fn === "restore_extra_v2") return { data: { applied_total: extraWrote, lost: {}, reasons: {}, errors: {} }, error: null };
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

describe("a restore that writes nothing", () => {
  it("fails out loud on an empty account instead of saying the rows were already there", async () => {
    accountHasData = false;
    v2Wrote = 0;
    extraWrote = 0;
    await expect(restoreBackup(FILE)).rejects.toThrow(/restore wrote nothing/);
  });

  it("says nothing changed, and names the reason he can act on", async () => {
    accountHasData = false;
    v2Wrote = 0;
    extraWrote = 0;
    const err = await restoreBackup(FILE).catch((e: unknown) => e);
    const said = restoreFailureReason(err);
    expect(said).toContain("مفيش حاجة اتغيرت");
    expect(said).not.toContain("سبب غير معروف");
  });

  it("stays quiet when the account already has work and the file is simply a second run", async () => {
    accountHasData = true;
    v2Wrote = 0;
    extraWrote = 0;
    const r = await restoreBackup(FILE);
    expect(r.restored).toBe(0);
  });

  it("stays quiet when the restore did write something", async () => {
    accountHasData = false;
    v2Wrote = 2;
    extraWrote = 0;
    const r = await restoreBackup(FILE);
    expect(r.restored).toBe(2);
  });
});
