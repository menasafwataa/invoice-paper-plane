import { describe, expect, it, vi } from "vitest";

// A backup built while the connection was down: some tables came from the phone's copy, and the file
// itself says so. Deleting his books must not be reachable through it.
const result = {
  file: new File(["{}"], "sales-backup-x-partial.json.gz", { type: "application/gzip" }),
  skipped: [] as string[],
  device: ["invoices"],
  missing: ["invoice_items"],
  complete: false,
};

vi.mock("@/lib/backup", () => ({
  backupFile: vi.fn(async () => result),
  partialBackupWarning: vi.fn(() => "النسخة دي ناقصة"),
  readBackupFile: vi.fn(async () => ({
    _meta: { device: ["invoices"], missing: ["invoice_items"], complete: false },
    invoices: [{ id: 1 }, { id: 2 }],
    invoice_items: [],
  })),
  saveLocalBackup: vi.fn(async () => ({ id: "x", name: "x", createdTime: "", size: 0, where: "phone" })),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: vi.fn() } }));

const { backupBeforeDelete, DeleteBackupError } = await import("@/lib/delete-data");

describe("deleting data with a partial backup", () => {
  it("stops before saving anything and says a full copy has to come first", async () => {
    await expect(backupBeforeDelete({ invoices: 2 })).rejects.toBeInstanceOf(DeleteBackupError);
    await expect(backupBeforeDelete({ invoices: 2 })).rejects.toThrow(/النسخة ناقصة/);
  });
});
