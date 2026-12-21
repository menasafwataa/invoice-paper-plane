import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: () => ({ insert: () => ({ select: async () => ({ data: null, error: null }) }) }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

import { resetOfflineCacheForTests, writeOfflineEntry } from "@/lib/offline-cache";
import { applySheetImportLocally, ImportNotAppliedError } from "@/lib/sheet/local-apply";
import { runSheetImport } from "@/lib/sheet/run";

const UID = "u-import";
const entry = (data: unknown) => ({ data, savedAt: Date.now(), queryKey: ["x"] });

beforeEach(async () => {
  await resetOfflineCacheForTests();
});

describe("الاستيراد: رد فاضي من السيرفر = فشل", () => {
  it("null مش نجاح", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(runSheetImport("customers", [{ row: 2, values: { name: "أحمد" } }])).rejects.toThrow();
  });

  it("أرقام السيرفر هي اللي بترجع", async () => {
    rpc.mockResolvedValueOnce({ data: { created: 3, updated: 1, rows: 4, dropped: [] }, error: null });
    await expect(runSheetImport("customers", [{ row: 2, values: { name: "أحمد" } }])).resolves.toEqual({
      created: 3,
      updated: 1,
      rows: 4,
      dropped: [],
    });
  });
});

describe("الاستيراد في الشركة المحلية: بيتكتب على الجهاز فعلًا", () => {
  it("صف جديد بيتضاف للقايمة، والأرقام هي اللي اتكتبت", async () => {
    await writeOfflineEntry(UID, "customers", entry([{ id: "c1", name: "قديم", phone: "01000000000" }]) as never);
    const out = await applySheetImportLocally(UID, "customers", [
      { row: 2, values: { name: "أحمد" } },
      { row: 3, values: { name: "قديم", phone: "01111111111" } },
    ]);
    expect(out).toEqual({ created: 1, updated: 1, rows: 2, dropped: [] });
  });

  it("قايمة مش على الجهاز = فشل، مش كتابة قايمة ناقصة", async () => {
    await expect(
      applySheetImportLocally(UID, "suppliers", [{ row: 2, values: { name: "مورد" } }]),
    ).rejects.toBeInstanceOf(ImportNotAppliedError);
  });

  it("مفيش مستخدم = فشل", async () => {
    await expect(applySheetImportLocally("", "customers", [{ row: 2, values: { name: "أحمد" } }])).rejects.toBeInstanceOf(
      ImportNotAppliedError,
    );
  });
});
