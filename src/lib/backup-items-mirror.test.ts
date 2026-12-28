import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **التصدير ما يمسحش بنود المرآة** (٢٨ ديسمبر ٢٠٢٦، P0).
 *
 * على جهاز مينا: المرآة كان فيها ٥٤٬٢٩٨ سطر بنود، وصفوف المستندات (`invoice:<id>`) كان فيها ٥١٠ بس —
 * لأن صف المستند بيتكتب مع الحفظ/التعديل، والفواتير المستوردة القديمة مالهاش صف. أول تصدير في الوضع
 * المحلي كتب الـ٥١٠ فوق المرآة كلها. التست ده بيثبت إن التصدير بقى **يزوّد الناقص بس**.
 */

vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  lastUserId: async () => UID,
  storedUserId: () => UID,
}));
vi.mock("./local-only", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./local-only")>()),
  isLocalOnly: () => true,
  mayPush: () => false,
}));

// المستخدم اللي `fillInvoiceItemsMirror` بتقراه جاي من `lastUserId()` بتاع المرآة نفسها (مفتاح
// التخزين)، مش من `auth-session` — فبنكتبه في التخزين قبل كل تست. (البوابة: من غير السطر ده الدالة
// بتخرج فورًا وترجّع صفر، والتست بيفشل على الفاضي.)
let UID = "u-mirror";

const line = (id: string, invoiceId: string) => ({ id, invoice_id: invoiceId, product_name: "صنف", qty: 1, price: 10, total: 10 });

describe("مرآة بنود الفواتير", () => {
  beforeEach(async () => {
    // معرّف مستخدم مختلف لكل تست: الحالة بتتسرّب بين التستين لأن المخزن واحد، والتاني كان بيشوف
    // صفوف الأول فيرفض الحارس (سلوك صح، تست غلط).
    UID = `u-mirror-${Math.random().toString(36).slice(2, 8)}`;
    const { resetOfflineCacheForTests, offlineLastUserStorageKey } = await import("./offline-cache");
    resetOfflineCacheForTests();
    localStorage.clear();
    localStorage.setItem(offlineLastUserStorageKey(), UID);
  });

  it("تصدير على مرآة مليانة وصفوف مستندات قليلة ⇒ المرآة تفضل كاملة", async () => {
    const { writeOfflineEntry, readOfflineEntry } = await import("./offline-cache");
    const { fillInvoiceItemsMirror } = await import("./backup");

    const mirror = Array.from({ length: 50 }, (_, i) => line(`m${i}`, `inv-${i}`));
    await writeOfflineEntry(UID, "invoice_items", { data: mirror, savedAt: 1 } as never);
    // صف مستند واحد فيه بنود (اللي بيكتبه الحفظ)، وفاتورة تانية بلا صف مستند خالص.
    await writeOfflineEntry(
      UID,
      "invoice:i1",
      { data: { id: "i1", total: 10, invoice_items: [line("d1", "i1")] }, savedAt: 2 } as never,
    );

    const out = await fillInvoiceItemsMirror();
    const rows = (await readOfflineEntry<unknown[]>("invoice_items", UID)) ?? [];
    expect(rows.length).toBe(51); // ٥٠ من المرآة + ١ جديد من صف المستند
    expect(out.rows).toBe(51);
    // ومفيش صف من المرآة اتشال.
    for (const row of mirror) expect(rows.some((r) => (r as { id?: string }).id === row.id)).toBe(true);
  });

  it("صف مستند بلا بنود ما بيمسحش صفوف المرآة", async () => {
    const { writeOfflineEntry, readOfflineEntry } = await import("./offline-cache");
    const { fillInvoiceItemsMirror } = await import("./backup");
    await writeOfflineEntry(UID, "invoice_items", { data: [line("m1", "inv-1")], savedAt: 1 } as never);
    await writeOfflineEntry(UID, "invoice:i2", { data: { id: "i2", total: 0, invoice_items: [] }, savedAt: 2 } as never);
    await fillInvoiceItemsMirror();
    const rows = (await readOfflineEntry<unknown[]>("invoice_items", UID)) ?? [];
    expect(rows.length).toBe(1);
  });
});
