import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));

import { invoicesForScreen } from "./data";
import { rememberLocalInvoice } from "./invoice-cache";
import { clearOfflineMirror, readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";

/**
 * **الحفظ → القايمة → الفاتورة نفسها** (٢٧ ديسمبر ٢٠٢٦، شكوى مينا الحية).
 *
 * بالحرف: «بتتعمل بتختفي من الجهاز، بضطر اقفل البرنامج وافتحه تاني عشان تظهر معايا، وبعد ما بتظهر
 * تقول لي البنود مش موجودة والفاتورة مش موجودة».
 *
 * التست بيمشي نفس الترتيب اللي مسار الحفظ بيمشيه في الوضع المحلي (`new-invoice.tsx` بينادي
 * `rememberLocalInvoice` بالفاتورة **وبنودها**)، وبعدها بيسأل نفس السؤالين اللي الشاشة بتسألهم:
 * الفاتورة في القايمة؟ والفاتورة نفسها على الجهاز ببنودها؟
 */
const uid = "u-save-test";
const invoice = (over: Record<string, unknown> = {}) =>
  ({
    id: "inv-new-1",
    number: "00001",
    invoice_type: "credit_sale",
    party_id: "c1",
    party_name: "عميل",
    total: 1015,
    paid_amount: 1015,
    discount: 0,
    created_at: "2026-12-27T13:00:00.000Z",
    created_by: uid,
    ...over,
  }) as never;
const lines = [
  { id: "l1", invoice_id: "inv-new-1", product_id: "p1", name: "صنف", qty: 1, price: 1000, discount: 0, total: 1000 },
  { id: "l2", invoice_id: "inv-new-1", product_id: "p2", name: "صنف تاني", qty: 1, price: 15, discount: 0, total: 15 },
] as never[];

beforeEach(async () => {
  localStorage.clear();
  resetOfflineCacheForTests();
  clearOfflineMirror(uid);
  await readOfflineEntry("invoices", uid);
});

describe("فاتورة اتحفظت على الجهاز: بتظهر في القايمة وببنودها", () => {
  it("بعد الحفظ فورًا: الفاتورة في القايمة من غير إعادة تشغيل", async () => {
    await rememberLocalInvoice(uid, invoice({ invoice_items: lines }) as never);
    const list = await invoicesForScreen(uid);
    expect(list.map((r) => r.id)).toContain("inv-new-1");
  });

  it("بعد الحفظ فورًا: الفاتورة نفسها على الجهاز ببنودها", async () => {
    await rememberLocalInvoice(uid, invoice({ invoice_items: lines }) as never);
    const doc = (await readOfflineEntry("invoice:inv-new-1", uid)) as { invoice_items?: unknown[] } | undefined;
    expect(doc?.invoice_items?.length).toBe(2);
  });

  it("صف بلا بنود بعد صف ببنود ما يمسحش البنود", async () => {
    await rememberLocalInvoice(uid, invoice({ invoice_items: lines }) as never);
    await rememberLocalInvoice(uid, invoice() as never);
    const doc = (await readOfflineEntry("invoice:inv-new-1", uid)) as { invoice_items?: unknown[] } | undefined;
    expect(doc?.invoice_items?.length).toBe(2);
  });

  it("القايمة بتحمل بنود الفاتورة اللي عليها", async () => {
    await rememberLocalInvoice(uid, invoice({ invoice_items: lines }) as never);
    /**
     * **المستندات بتتقرا لما الشاشة تطلبها** (٢٧ ديسمبر ٢٠٢٦): `withDocuments` مطلوب عشان بنود
     * صف المستند تدخل القايمة؛ مسار `limit` بيستغنى عنها عشان الذاكرة (٢٧ كيلو للفاتورة).
     */
    const list = await invoicesForScreen(uid, { withDocuments: true });
    const row = list.find((r) => r.id === "inv-new-1") as unknown as { invoice_items?: unknown[] } | undefined;
    expect(row?.invoice_items?.length ?? 0).toBe(2);
  });
});
