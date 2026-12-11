import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What the phone keeps after a voucher it wrote comes back from the server.
 *
 * The statement reads the party's own copy of their vouchers. A receipt is queued first and lands
 * later; when it lands the queue entry is cleared, and if the party's copy is not written with it
 * the next read - the one that happens on a weak link from the copy - brings back a statement
 * without the receipt and a balance that still owes it. These tests hold that copy to account:
 * saved on the way in, corrected on an edit, gone on a delete.
 */

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
vi.mock("./data", () => ({
  savePayment: async (a: { id?: string; amount?: number; party_id?: string }) => ({
    id: a.id ?? "srv-1",
    amount: a.amount ?? 0,
    party_id: a.party_id ?? "c1",
    party_type: "customer",
    method: "نقدي",
    created_at: "2026-12-11T12:00:00.000Z",
  }),
  updatePayment: async () => undefined,
  deleteRow: async () => undefined,
  saveExpense: async () => undefined,
  addAdvance: async () => undefined,
  saveQuotation: async () => undefined,
  upsertProduct: async () => undefined,
  setProductStopped: async () => undefined,
  setProductQty: async () => undefined,
  NotAllowedError: class NotAllowedError extends Error {},
  upsertParty: async () => undefined,
  addVisit: async () => undefined,
  deleteInvoice: async () => undefined,
  updateExpense: async () => undefined,
  collectCheque: async () => undefined,
  returnCheque: async () => undefined,
  deleteCheque: async () => undefined,
  uploadReceipt: async () => "u1/r.jpg",
  saveCheque: async () => undefined,
  updateCheque: async () => undefined,
  deleteCategoryRow: async () => undefined,
  deleteOrder: async () => undefined,
  deletePriceList: async () => undefined,
  deletePromotion: async () => undefined,
  deleteQuotation: async () => undefined,
  removeMember: async () => undefined,
  removeWarehouse: async () => undefined,
  renameCompany: async () => undefined,
  saveCompanyLogo: async () => undefined,
  saveOrder: async () => undefined,
  savePromotion: async () => undefined,
  saveSettings: async () => undefined,
  setMemberRole: async () => undefined,
  setNotifyThresholds: async () => undefined,
  uploadLogo: async () => undefined,
  setDefaultPriceList: async () => undefined,
  setListPrice: async () => undefined,
  setMemberTarget: async () => undefined,
  setProductCategories: async () => undefined,
  transferStock: async () => undefined,
  updateSalePrices: async () => undefined,
  upsertCategory: async () => undefined,
  savePriceList: async () => undefined,
}));
vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return {
    ...actual,
    lastUserId: async () => "u1",
    readOfflineEntry: async (key: string) => store.get(key),
    writeOfflineEntry: async (_userId: string, key: string, entry: { data: unknown }) => {
      store.set(key, entry.data);
    },
  };
});
vi.mock("./receipt-store", () => ({ dropPendingReceipt: async () => undefined, getPendingReceipt: async () => undefined }));
vi.mock("./pending-logo", () => ({ dropPendingLogo: async () => undefined, getPendingLogo: async () => undefined }));
vi.mock("./share", async () => {
  const actual = await vi.importActual<typeof import("./share")>("./share");
  return { ...actual, rememberLogoFile: async () => undefined, setPendingLogo: async () => undefined };
});
vi.mock("./sheet/run", () => ({ runSheetImport: async () => undefined }));

import { flushWrites, readWrites, writeOrQueue, type QueuedWrite } from "./write-queue";

const partyCopy = "party_payments:c1";
const voucher = { op: "payment" as const, args: { party_type: "customer" as const, party_id: "c1", party_name: "أحمد", amount: 250, notes: null, method: "نقدي", reference: null, group_id: null, invoice_id: null } };

describe("the party's own vouchers on the device", () => {
  beforeEach(() => {
    store.clear();
    localStorage.clear();
  });

  it("gets the receipt the server confirmed, so a statement read afterwards has it", async () => {
    // The phone has read this party's list before: the copy exists, without the new receipt.
    store.set(partyCopy, [{ id: "old-1", party_id: "c1", party_type: "customer", amount: 100, direction: "in", method: "نقدي", created_at: "2026-12-01T10:00:00.000Z" }]);
    await writeOrQueue(voucher);
    expect(readWrites("u1")).toHaveLength(1);

    await flushWrites("u1");

    expect(readWrites("u1")).toHaveLength(0);
    const copy = store.get(partyCopy) as Array<{ id: string; amount: number }>;
    expect(copy.map((r) => r.amount)).toContain(250);
    expect(copy).toHaveLength(2);
  });

  it("takes the receipt out of the copy when it is deleted", async () => {
    store.set(partyCopy, [{ id: "pay-9", party_id: "c1", party_type: "customer", amount: 250, direction: "in", method: "نقدي", created_at: "2026-12-11T12:00:00.000Z" }]);
    store.set("payments", [{ id: "pay-9", party_id: "c1", party_type: "customer", amount: 250, direction: "in", method: "نقدي", created_at: "2026-12-11T12:00:00.000Z" }]);
    const del: QueuedWrite = { op: "payment_delete", qid: "W-d", clientId: "x", createdAt: Date.now(), attempts: 0, args: { id: "pay-9" } };
    localStorage.setItem("owrites-v1:u1", JSON.stringify([del]));

    await flushWrites("u1");

    expect((store.get(partyCopy) as unknown[]).length).toBe(0);
  });

  it("carries an edited amount into the copy", async () => {
    store.set(partyCopy, [{ id: "pay-9", party_id: "c1", party_type: "customer", amount: 250, direction: "in", method: "نقدي", created_at: "2026-12-11T12:00:00.000Z" }]);
    store.set("payments", [{ id: "pay-9", party_id: "c1", party_type: "customer", amount: 250, direction: "in", method: "نقدي", created_at: "2026-12-11T12:00:00.000Z" }]);
    const edit: QueuedWrite = { op: "payment_update", qid: "W-u", clientId: "x", createdAt: Date.now(), attempts: 0, args: { id: "pay-9", patch: { amount: 300 } } };
    localStorage.setItem("owrites-v1:u1", JSON.stringify([edit]));

    await flushWrites("u1");

    expect((store.get(partyCopy) as Array<{ amount: number }>)[0]!.amount).toBe(300);
  });
});
