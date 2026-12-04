import { Blob as NodeBlob } from "node:buffer";
// jsdom's Blob has no stream(); the browser's does.
globalThis.Blob = NodeBlob as unknown as typeof Blob;
import { beforeEach, describe, expect, it, vi } from "vitest";

const uploads: Array<{ path: string; type?: string }> = [];
const rpcs: Array<{ fn: string; args: Record<string, unknown> }> = [];
let stored: Uint8Array = new Uint8Array();

vi.mock("@/lib/backup.functions", () => ({
  listLegacyBackups: vi.fn(async () => {
    throw new Error("no hosted server");
  }),
  loadLegacyBackup: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const rows = (t: string) => (t === "products" ? [{ id: "p1" }] : []);
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } }, error: null }) },
    from: (t: string) => ({
      select: () => ({
        order: () => ({ range: async () => ({ data: rows(t), error: null }) }),
        maybeSingle: async () => ({ data: { store_name: "x" }, error: null }),
      }),
    }),
    storage: {
      from: () => ({
        upload: async (path: string, bytes: Uint8Array, opts: { contentType?: string }) => {
          uploads.push({ path, type: opts.contentType });
          stored = bytes;
          return { error: null };
        },
        list: async () => ({ data: [{ name: "sales-backup-2026-12-04T10-00-00-000Z.json.gz", created_at: "2026-12-04T10:00:00Z", metadata: { size: 5 } }], error: null }),
        remove: async () => ({ error: null }),
        download: async () => ({ data: new Blob([stored as BlobPart]), error: null }),
      }),
    },
    rpc(this: unknown, fn: string, args: Record<string, unknown>) {
      if (this !== client) throw new Error("rpc called detached");
      rpcs.push({ fn, args });
      return Promise.resolve({ data: fn === "restore_backup" ? 3 : { incoming: { products: 1 }, current: {} }, error: null });
    },
  };
  return { supabase: client };
});

import { listBackups, previewRestore, restoreBackup, uploadBackup } from "./backup";

describe("backup in the app", () => {
  beforeEach(() => {
    uploads.length = 0;
    rpcs.length = 0;
  });

  it("uploads into the user's own folder and round-trips through restore", async () => {
    const f = await uploadBackup();
    expect(uploads[0].path).toBe(`u1/${f.name}`);
    expect(uploads[0].type).toBe("application/gzip");
    const p = await previewRestore({ data: { fileId: f.id } });
    expect(p.incoming.products).toBe(1);
    expect(rpcs[0].fn).toBe("restore_backup_preview");
    expect((rpcs[0].args.p_data as { products: unknown[] }).products).toEqual([{ id: "p1" }]);
    expect((await restoreBackup({ data: { fileId: f.id } })).restored).toBe(3);
  });

  it("lists own copies when the hosted server (old Drive copies) is unreachable", async () => {
    const files = await listBackups();
    expect(files).toHaveLength(1);
    expect(files[0].size).toBe(5);
  });

  it("refuses a file id that is not a backup name", async () => {
    await expect(previewRestore({ data: { fileId: "../other/x" } })).rejects.toThrow();
  });
});
