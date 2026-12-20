import { describe, expect, it, vi } from "vitest";

const closeSpy = vi.hoisted(() => vi.fn());

vi.mock("./local-db", () => ({
  buildLocalDb: async () => ({ close: closeSpy }),
  compareWithJs: () => ({ ok: true, diffs: [], numbers: {} }),
}));
vi.mock("./offline-cache", () => ({
  readSavedListLoose: async () => [],
  writeOfflineEntry: async () => undefined,
  readOfflineEntry: async () => undefined,
  removeOfflineEntry: async () => true,
}));

import { migrateToLocalDb } from "./local-db-migrate";

describe("الترقية بتفك القاعدة المؤقتة", () => {
  it("بعد المقارنة القاعدة بتتقفل، مفيش محرك شغال في الذاكرة للأبد", async () => {
    closeSpy.mockClear();
    const report = await migrateToLocalDb("u1", {
      snapshot: {
        invoices: [{ id: "i1", number: "1", invoice_type: "credit_sale", total: 100, paid_amount: 0, created_at: "2026-01-01T00:00:00Z" }],
        invoice_items: [],
        customers: [],
        suppliers: [],
        payments: [],
        products: [],
      } as never,
    });
    expect(report.built).toBe(true);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });
});
