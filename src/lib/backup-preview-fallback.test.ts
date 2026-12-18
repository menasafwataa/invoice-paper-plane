import { beforeEach, describe, expect, it, vi } from "vitest";

let answer: { data: unknown; error: { message: string } | null } = { data: null, error: null };
const calls: string[] = [];

vi.mock("@/integrations/supabase/client", () => {
  const client = {
    rpc: async (fn: string) => {
      calls.push(fn);
      if (fn === "ensure_my_company") return { data: "c1", error: null };
      return answer;
    },
    from: () => ({
      select: () => ({ order: () => ({ range: async () => ({ data: [], error: null }) }) }),
    }),
  };
  return { supabase: client };
});

import { previewCountsOrNull } from "./backup";

describe("the comparison before a restore", () => {
  beforeEach(() => {
    calls.length = 0;
  });

  it("comes back with the counts when the database answers", async () => {
    answer = { data: { incoming: { invoices: 3 }, current: { invoices: 1 }, conflicts: {} }, error: null };
    await expect(previewCountsOrNull({ invoices: [] })).resolves.toEqual({
      incoming: { invoices: 3 },
      current: { invoices: 1 },
      conflicts: {},
    });
  });

  it("steps aside when the database cannot run the comparison at all", async () => {
    // The production answer on 13 December: the preview query asked product_stock for an id column.
    answer = { data: null, error: { message: "column x.id does not exist" } };
    await expect(previewCountsOrNull({ invoices: [] })).resolves.toBeNull();
  });

  it("still stops for someone who is not allowed to restore", async () => {
    answer = { data: null, error: { message: "only the owner or a manager can restore a backup" } };
    await expect(previewCountsOrNull({ invoices: [] })).rejects.toThrow(/only the owner or a manager/);
  });

  it("still stops when the file is not a backup", async () => {
    answer = { data: null, error: { message: "invalid backup" } };
    await expect(previewCountsOrNull({})).rejects.toThrow(/invalid backup/);
  });
});
