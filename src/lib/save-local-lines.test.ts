import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));

import { readOfflineEntry, resetOfflineCacheForTests, clearOfflineMirror } from "./offline-cache";
import { enqueueInvoice, readQueue } from "./offline-queue";
import { applyQueuedLocally } from "./local-queue-compact";

/**
 * **الحفظ المحلي بيكتب البنود مع الرأس** (٢٧ ديسمبر ٢٠٢٦).
 *
 * شكوى مينا الحية: «الفاتورة بتتعمل بتختفي… وبعد ما بتظهر تقول لي البنود مش موجودة». مسار الحفظ في
 * الوضع المحلي هو الطابور: `enqueueInvoice` ثم `applyQueuedLocally`، واللي بيكتب نسخة الجهاز من
 * صف `pendingAsInvoices` — والصف ده لازم يبقى شايل بنوده. التست ده بيثبّت إن الرأس والبنود بيتكتبوا
 * مع بعض في نفس اللحظة، وإن الصف ما بيتشالش من الطابور غير بعد ما نسخته تثبت.
 */
const uid = "u-local-save";
const payload = {
  invoice_type: "cash_sale",
  party_id: "c1",
  party_name: "الرضا ماركت نجع ابو سلام ادفا",
  subtotal: 1015,
  discount: 0,
  total: 1015,
  paid_amount: 1015,
  branch_id: null,
  warehouse_id: null,
  notes: null,
} as never;
const items = [
  { id: "i1", product_id: "p1", product_name: "صنف", qty: 1, price: 1000, discount: 0, total: 1000 },
  { id: "i2", product_id: "p2", product_name: "صنف تاني", qty: 1, price: 15, discount: 0, total: 15 },
] as never[];

beforeEach(async () => {
  localStorage.clear();
  resetOfflineCacheForTests();
  clearOfflineMirror(uid);
  await readOfflineEntry("invoices", uid);
});

describe("حفظ محلي: الرأس والبنود في نفس المستند", () => {
  it("المستند على الجهاز فيه البنود بعد الحفظ مباشرة", async () => {
    const parked = enqueueInvoice(uid, payload, items, Date.now(), "save-key-1");
    expect(parked.stored).toBe(true);
    const applied = await applyQueuedLocally(uid, parked.localId);
    expect(applied).toBe(true);
    const doc = (await readOfflineEntry(`invoice:${parked.localId}`, uid)) as
      | { total?: number; invoice_items?: unknown[] }
      | undefined;
    expect(doc?.total).toBe(1015);
    expect(doc?.invoice_items?.length).toBe(2);
  });

  it("الصف بيتشال من الطابور بعد ما نسخته تثبت", async () => {
    const parked = enqueueInvoice(uid, payload, items, Date.now(), "save-key-2");
    await applyQueuedLocally(uid, parked.localId);
    expect(readQueue(uid).some((q) => q.localId === parked.localId)).toBe(false);
  });
});
