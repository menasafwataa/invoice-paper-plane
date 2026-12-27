import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { readOfflineEntry, resetOfflineCacheForTests, snapshotReadsForTests, writeOfflineEntry } from "./offline-cache";

/**
 * **فتح فاتورة واحدة ما يقراش النسخة كلها** (٢٧ ديسمبر ٢٠٢٦، مينا: «الشاشة بتقعد ١٠ ثواني»).
 *
 * `readOfflineEntry('invoice:<id>')` كان بيدوّر بالاسم المجرّد، ولو مش لاقيه بيروح على `read(uid)`
 * — **قراءة كل مستندات الجهاز** — قبل ما يجرّب مطابقة المفتاح. على ١٠٨٣٠ فاتورة ده ثواني، و`invoiceQuery`
 * ليها سقف ثانية واحدة. القاعدة الجديدة: مطابقة آخر المفتاح الأول، وبعدها الكتابة بالاسم المجرّد.
 *
 * التست بيقيس السلوك مش النص: بيعدّ نداءات `getAll` (القراءة الكاملة) أثناء قراءة فاتورة واحدة،
 * ولازم تكون **صفر**.
 */
const uid = "u-open-test";
const doc = { id: "inv-x", number: "L-CS-1", total: 1015, invoice_items: [{ id: "l1" }] };

/** عدد قراءات الصفوف (get/getAll) — مقياس «الشغل اللي بيتعمل لفتح فاتورة واحدة». */
let rowReads = 0;
const realGetAll = IDBObjectStore.prototype.getAll;
const realGet = IDBObjectStore.prototype.get;
IDBObjectStore.prototype.getAll = function patchedAll(this: IDBObjectStore, ...args: unknown[]) {
  rowReads += 1;
  return (realGetAll as unknown as (...a: unknown[]) => IDBRequest).apply(this, args);
} as typeof realGetAll;
IDBObjectStore.prototype.get = function patchedGet(this: IDBObjectStore, ...args: unknown[]) {
  rowReads += 1;
  return (realGet as unknown as (...a: unknown[]) => IDBRequest).apply(this, args);
} as typeof realGet;

beforeEach(() => {
  rowReads = 0;
  resetOfflineCacheForTests();
});

describe("فتح فاتورة واحدة = قراءة مفتاح واحد", () => {
  it("المستند بيتلاقى بالمعرّف من غير قراءة بقية المستندات", async () => {
    // ٢٠٠ مستند على الجهاز + المستند المطلوب — زي جهاز فيه تاريخ كامل
    for (let i = 0; i < 200; i += 1) {
      await writeOfflineEntry(uid, `invoice:other-${i}`, { data: { id: `other-${i}`, total: 10 }, savedAt: Date.now() });
    }
    await writeOfflineEntry(uid, "invoice:inv-x", { data: doc, savedAt: Date.now() });
    resetOfflineCacheForTests();
    rowReads = 0;
    const found = (await readOfflineEntry("invoice:inv-x", uid)) as { id?: string; invoice_items?: unknown[] } | undefined;
    expect(found?.id).toBe("inv-x");
    expect(found?.invoice_items).toHaveLength(1);
    // مفتاح واحد (أو اتنين: الاسم + السكوب) — مش ٢٠١ مستند
    expect(rowReads).toBeLessThan(5);
    // والأهم: مفيش قراءة للنسخة الكاملة
    expect(snapshotReadsForTests()).toBe(0);
  });
});
