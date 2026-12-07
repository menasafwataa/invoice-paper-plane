import { Blob as NodeBlob } from "node:buffer";
// jsdom's Blob has no stream(); the browser's does.
globalThis.Blob = NodeBlob as unknown as typeof Blob;
// jsdom's File has no arrayBuffer(); Node's Blob does, so the picked-file path is tested on it.
class NodeFile extends NodeBlob {
  name: string;
  lastModified = Date.now();
  constructor(parts: BlobPart[], name: string, opts?: BlobPropertyBag) {
    super(parts as ConstructorParameters<typeof NodeBlob>[0], opts);
    this.name = name;
  }
}
globalThis.File = NodeFile as unknown as typeof File;
import { beforeEach, describe, expect, it, vi } from "vitest";

const uploads: Array<{ path: string }> = [];
const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
// restore_backup_v2 arrives with a migration; until he runs it the function is missing.
let v2Missing = false;

vi.mock("@/lib/backup.functions", () => ({
  listLegacyBackups: vi.fn(async () => {
    throw new Error("no hosted server");
  }),
  loadLegacyBackup: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const rows = (t: string) => (t === "products" ? [{ id: "p1", name: "صنف" }] : []);
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: (t: string) => ({
      select: () => ({
        order: () => ({ range: async () => ({ data: rows(t), error: null }) }),
        limit: async () => ({ data: rows(t), error: null }),
        maybeSingle: async () => ({ data: { store_name: "x", currency_code: "EGP", app_pin_hash: "hash" }, error: null }),
      }),
    }),
    storage: {
      from: () => ({
        upload: async (path: string) => {
          uploads.push({ path });
          return { error: null };
        },
        list: async () => ({
          data: [{ name: "sales-backup-2026-12-04T10-00-00-000Z.json.gz", created_at: "2026-12-04T10:00:00Z", metadata: { size: 5 } }],
          error: null,
        }),
        remove: async () => ({ error: null }),
        download: async () => ({ data: null, error: { message: "not here" } }),
      }),
    },
    rpc(this: unknown, fn: string, args: Record<string, unknown>) {
      if (this !== client) throw new Error("rpc called detached");
      rpcs.push({ fn, args });
      if (fn === "restore_backup_v2") {
        return Promise.resolve(
          v2Missing
            ? { data: null, error: { message: "Could not find the function public.restore_backup_v2" } }
            : { data: { total: 5, skipped: { invoices: 1 } }, error: null },
        );
      }
      const n = fn === "restore_backup" ? 3 : fn === "restore_extra" ? 2 : null;
      return Promise.resolve({ data: n ?? { incoming: { products: 1 }, current: {} }, error: null });
    },
  };
  return { supabase: client };
});

import { backupFile, buildBackup, listCloudBackups, previewRestore, readBackupFile, readCloudBackup, restoreBackup } from "./backup";

describe("backup in the app", () => {
  beforeEach(() => {
    uploads.length = 0;
    rpcs.length = 0;
    v2Missing = false;
  });

  it("builds the file with every table and the settings, and never uploads it", async () => {
    const backup = await buildBackup();
    // The seven core tables are always there; the extras are read too, one table at a time.
    for (const t of [
      "products", "customers", "suppliers", "invoices", "invoice_items", "payments", "expenses",
      "cheques", "quotations", "orders", "wanted_items", "member_targets", "activity_log",
      "memberships", "activation_requests", "companies", "company_members",
    ]) {
      expect(Object.keys(backup)).toContain(t);
    }
    expect(Object.keys(backup)).toContain("app_settings");
    // The PIN hash never travels, even though the settings row carries it.
    expect((backup["app_settings"] as Record<string, unknown>[])[0]).toEqual({ store_name: "x", currency_code: "EGP" });
    expect((backup["_meta"] as { version: number }).version).toBe(4);
    expect((backup["products"] as unknown[])[0]).toEqual({ id: "p1", name: "صنف" });

    const { file, skipped } = await backupFile();
    expect(file.name).toMatch(/^sales-backup-.+\.json\.gz$/);
    expect(file.size).toBeGreaterThan(0);
    expect(skipped).toEqual([]);
    expect(uploads).toHaveLength(0);

    // What the share sheet sends is exactly what a restore reads back.
    const back = (await readBackupFile(file)) as { products: unknown[] };
    expect(back["products"]).toEqual([{ id: "p1", name: "صنف" }]);
  });

  it("reads a plain json backup the user picked, and refuses rubbish", async () => {
    const plain = new File([JSON.stringify({ products: [{ id: "x" }] })], "sales-backup-2026-12-05.json", { type: "application/json" });
    expect(((await readBackupFile(plain)) as { products: unknown[] }).products).toEqual([{ id: "x" }]);
    const bad = new File(["not json"], "notes.txt", { type: "text/plain" });
    await expect(readBackupFile(bad)).rejects.toThrow();
  });

  it("previews and restores from the parsed file itself", async () => {
    const p = await previewRestore({ products: [{ id: "p1" }] });
    expect(p.incoming["products"]).toBe(1);
    expect(rpcs[0]!.fn).toBe("restore_backup_preview");
    expect((rpcs[0]!.args["p_data"] as { products: unknown[] }).products).toEqual([{ id: "p1" }]);
    // The full restore says what went in and what it skipped (a colliding invoice number).
    const back = await restoreBackup({ products: [] });
    expect(back.restored).toBe(7);
    expect(back.skipped).toEqual({ invoices: 1 });
    expect(rpcs[1]!.fn).toBe("restore_backup_v2");
    // restore_extra is asked for too; the mock answers, so the counts add up.
    expect(rpcs.map((r) => r.fn)).toContain("restore_extra");
  });

  it("still restores through the old function when the migration has not been run", async () => {
    v2Missing = true;
    const back = await restoreBackup({ products: [] });
    expect(back.restored).toBe(5);
    expect(back.skipped).toEqual({});
    expect(rpcs.map((r) => r.fn)).toEqual(["restore_backup_v2", "restore_backup", "restore_extra"]);
  });

  it("still lists the copies made before, marked as on the account", async () => {
    const files = await listCloudBackups();
    expect(files).toHaveLength(1);
    expect(files[0]!.size).toBe(5);
    expect(files[0]!.where).toBe("account");
  });

  it("refuses a file id that is not a backup name", async () => {
    await expect(readCloudBackup("../other/x")).rejects.toThrow();
  });
});
