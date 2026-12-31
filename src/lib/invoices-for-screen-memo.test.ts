import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **النداء التاني في نفس الفتحة ما بيعيدش البناء** (٢٧ ديسمبر ٢٠٢٦).
 *
 * `invoicesQuery` و`readAll("invoices")` (جوه `balancesOfParties`) بينادوا `invoicesForScreen` في أول
 * فتحة، وكل نداء كان بيعيد بناء القايمة كلها (اتحاد ٤ أسماء + دمج صف مستند لكل فاتورة + ترتيب).
 * القياس على أحجام مينا: ١١٤ مللي و+٢٧٫٦ ميجا للنداءين، مقابل ٥٤ مللي و+١٣٫٧ ميجا بعد الميمو.
 *
 * الاختبار ده بيحرس حاجتين: (١) نفس المدخلات ⇒ نفس المرجع (مفيش بناء تاني)، و(٢) أي كتابة جديدة
 * ⇒ بناء جديد والقايمة تشوف الصف الجديد. لو حد شال الميمو، الأول بيفشل؛ ولو المفتاح ما بقاش يلتقط
 * الكتابة، التاني بيفشل.
 *
 * ملاحظة: الموديولات بتتحاكى **بتمرير الأصل** (`importOriginal`) — `data.ts` بياخد من `scope` حاجات
 * تانية غير `cacheScope` (الشركة والفرع)، ونسخة مقطوعة من الموديول كانت بتخلي النداء نفسه يرمي.
 */
vi.mock("./scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./scope")>()),
  cacheScope: () => "company-1",
}));
vi.mock("./auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./auth-session")>()),
  storedUserId: () => "u-memo",
}));

const UID = "u-memo";

const invoice = (i: number) => ({
  id: `inv-${i}`,
  number: String(1000 + i),
  invoice_type: "credit_sale" as const,
  party_id: "c1",
  party_name: "عميل",
  total: 100,
  paid_amount: 0,
  created_at: new Date(Date.UTC(2025, 0, 1) + i * 60_000).toISOString(),
});

describe("invoicesForScreen — الميمو", () => {
  beforeEach(async () => {
    const { resetOfflineCacheForTests, forgetInvoiceDocuments } = await import("./offline-cache");
    const { forgetInvoicesForScreenMemo } = await import("./data");
    forgetInvoicesForScreenMemo();
    forgetInvoiceDocuments();
    resetOfflineCacheForTests();
  });

  it("نداءين ورا بعض بيرجّعوا نفس المرجع ونفس الصفوف", async () => {
    const { writeOfflineEntry } = await import("./offline-cache");
    const { invoicesForScreen } = await import("./data");
    const savedAt = Date.now();
    await writeOfflineEntry(UID, "invoices", { data: [invoice(1), invoice(2), invoice(3)], savedAt } as never);

    const first = await invoicesForScreen(UID);
    const second = await invoicesForScreen(UID);
    expect(first.length).toBe(3);
    expect(second).toBe(first);
  });

  it("كتابة فاتورة جديدة بتبني من جديد والقايمة بتشوفها", async () => {
    const { writeOfflineEntry, forgetInvoiceDocuments } = await import("./offline-cache");
    const { invoicesForScreen } = await import("./data");
    const savedAt = Date.now();
    await writeOfflineEntry(UID, "invoices", { data: [invoice(1), invoice(2)], savedAt } as never);
    const first = await invoicesForScreen(UID);

    // نفس اللي بيحصل مع الحفظ: صف المستند بيتكتب، وكاش المستندات بيتصفّر.
    await writeOfflineEntry(UID, "invoice:inv-9", { data: invoice(9), savedAt } as never);
    forgetInvoiceDocuments();
    /**
     * **المستندات بتتقرا لما الشاشة تطلبها** (٢٧ ديسمبر ٢٠٢٦): `withDocuments` مطلوب عشان صف
     * المستند يدخل البناء؛ مسار `limit` مثلًا بيستغنى عنها عشان الذاكرة. الاختبار كان بينادي من
     * غيرها وبيتوقع الصف — ده اللي اتغيّر، مش سلوك القراءة.
     */
    const second = await invoicesForScreen(UID, { withDocuments: true });
    expect(second).not.toBe(first);
    expect(second.map((r) => r.id)).toContain("inv-9");
  });
});
