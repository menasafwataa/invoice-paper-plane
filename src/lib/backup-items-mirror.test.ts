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

const UID = "u-mirror";

const line = (id: string, invoiceId: string) => ({ id, invoice_id: invoiceId, product_name: "صنف", qty: 1, price: 10, total: 10 });

describe("مرآة بنود الفواتير", () => {
  beforeEach(async () => {
    const { resetOfflineCacheForTests } = await import("./offline-cache");
    resetOfflineCacheForTests();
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
