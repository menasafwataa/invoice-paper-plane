import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  offlineStorageKey,
  readOfflineEntry,
  resetOfflineCacheForTests,
  serializeSnapshot,
} from "./offline-cache";
import { flushPendingLocalInvoices, rememberLocalInvoice } from "./invoice-cache";
import type { Invoice } from "./types";

/**
 * **القراءة بنفس طريقة الشاشة** (٣١ ديسمبر ٢٠٢٦): الفلوش بيكتب الاسم **المقيّد**
 * `invoices:<scope>` (`invoice-cache.ts:971`)، والشاشة بتقرا اتحاد خمسة أسماء
 * (`data.ts` → `invoicesForScreen`). التست كان بيقرا `invoices` المجرّد، فالصف اللي وصل كان
 * موجود على الجهاز والتست بيبص في اسم تاني.
 */
const readScreenList = async (): Promise<Invoice[]> => {
  const { unionByFreshness } = await import("./data");
  const { readSavedEntryNamed } = await import("./offline-cache");
  const { scopeKey } = await import("./rep-scope");
  const names = ["invoices_saved", `invoices:${scopeKey()}`, "invoices", `invoices_full:${scopeKey()}`, "invoices_full"];
  const lists: Array<{ rows?: Invoice[]; savedAt: number }> = [];
  for (const name of names) {
    const stamped = await readSavedEntryNamed<Invoice[]>(USER, name).catch(() => undefined);
    const rows = Array.isArray(stamped?.data) ? stamped!.data : undefined;
    lists.push(rows ? { rows, savedAt: stamped?.savedAt ?? 0 } : { savedAt: stamped?.savedAt ?? 0 });
  }
  return unionByFreshness(lists);
};

/**
 * فاتورة وصلت السيرفر من الطابور: القايمة المحفوظة على الجهاز عليها الصف **قبل** ما سطر الطابور
 * يتمسح، وإلا أول إعادة فتح أوفلاين تقول إنها ضاعت (٢٠ ديسمبر ٢٠٢٦).
 *
 * والصف مش بيعمل قايمة من الصفر: القايمة اللي مش محفوظة أصلًا بتفضل مش محفوظة، لأن نسخة الجهاز
 * هي اللي الشاشة بتقرا منها — قايمة من صف واحد كانت هتقول إن دي كل فواتيره.
 */

// لكل اختبار مستخدم لوحده: كتابة الجهاز بتحصل في الخلفية، ولو اتنين اتشاركوا نفس المستخدم
// كتابة واحدة بتوصل بعد التاني وتبوّظ اللي بعده.
let USER = "u-landed";

const invoice = (id: string, party: string | null, createdAt: string, total = 1472): Invoice =>
  ({
    id,
    number: `CS-${id}`,
    invoice_type: party ? "credit_sale" : "cash_sale",
    party_id: party,
    party_name: party ? "عميل" : null,
    subtotal: total,
    discount: 0,
    total,
    paid_amount: party ? 0 : total,
    created_at: createdAt,
    invoice_items: [],
  }) as unknown as Invoice;

const seeded = (snap: Record<string, { data: unknown; savedAt: number }>) =>
  localStorage.setItem(offlineStorageKey(USER), serializeSnapshot(snap as never));

beforeEach(() => {
  USER = `u-landed-${Math.random().toString(36).slice(2, 10)}`;
  localStorage.clear();
  resetOfflineCacheForTests();
});

describe("الفاتورة اللي وصلت: القايمة المحفوظة عليها الصف", () => {
  it("بتحط الصف في تاريخ الفواتير المحفوظ، الأحدث الأول", async () => {
    const older = invoice("1", "p-1", "2026-12-19T09:00:00.000Z");
    const older2 = invoice("2", "p-1", "2026-12-19T10:00:00.000Z");
    seeded({ invoices: { data: [older2, older], savedAt: 1 } });
    resetOfflineCacheForTests();

    const landed = invoice("3", "p-1", "2026-12-20T09:00:00.000Z");
    await rememberLocalInvoice(USER, landed);
    // **قوايم الجهاز بتتكتب بعد الحفظ** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠): الكتابة اتنقلت بره
    // مسار الحفظ، فالاختبار بينتظر الدورة اللي بتكتبها — الحارس زي ما هو، التوقيت بقى لاحق.
    await flushPendingLocalInvoices();

    const copy = await readScreenList();
    expect(copy?.map((r) => r.id)).toEqual(["3", "2", "1"]);
  });

  it("الفاتورة النقدية (من غير طرف) بتنزل في القايمة كمان، مش في كشف طرف", async () => {
    seeded({ invoices: { data: [invoice("1", "p-1", "2026-12-19T09:00:00.000Z")], savedAt: 1 } });
    resetOfflineCacheForTests();

    // الفاتورة النقدية هي أكتر فاتورة بتتعمل، وكانت هي اللي بتغيب عن القايمة.
    await rememberLocalInvoice(USER, invoice("9", null, "2026-12-20T09:00:00.000Z", 500));
    // **قوايم الجهاز بتتكتب بعد الحفظ** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠): الكتابة اتنقلت بره
    // مسار الحفظ، فالاختبار بينتظر الدورة اللي بتكتبها — الحارس زي ما هو، التوقيت بقى لاحق.
    await flushPendingLocalInvoices();

    const copy = await readScreenList();
    expect(copy?.map((r) => r.id)).toEqual(["9", "1"]);
    // ومفيش كشف طرف اتفتح بالصف ده: الكشف ما بيتصنعش من صف واحد.
    expect(await readOfflineEntry<Invoice[]>("party_invoices:null", USER)).toBeUndefined();
  });

  it("بتحدّث صف موجود بدل ما تكرّره (تعديل على فاتورة اتحفظت قبل كده)", async () => {
    seeded({ invoices: { data: [invoice("7", "p-3", "2026-12-19T09:00:00.000Z", 1000)], savedAt: 1 } });
    resetOfflineCacheForTests();

    await rememberLocalInvoice(USER, invoice("7", "p-3", "2026-12-19T09:00:00.000Z", 1250));
    // **قوايم الجهاز بتتكتب بعد الحفظ** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠): الكتابة اتنقلت بره
    // مسار الحفظ، فالاختبار بينتظر الدورة اللي بتكتبها — الحارس زي ما هو، التوقيت بقى لاحق.
    await flushPendingLocalInvoices();

    const copy = await readScreenList();
    expect(copy).toHaveLength(1);
    expect(copy?.[0]?.total).toBe(1250);
  });
});

/**
 * الترتيب: الكتابة على الجهاز بتحصل **قبل** ما سطر الطابور يتمسح.
 *
 * النداء جوه `send` اللي `flushQueue` بتستناه، والمسح بعده في `offline-queue.ts`. لو الصف اتكتب
 * بعد المسح، إشارة الشبكة اللي بتقع في اللحظة دي بتسيب الجهاز من غير الفاتورة وهي اتحفظت.
 */
describe("ترتيب: الكتابة قبل المسح", () => {
  const route = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");
  const queue = readFileSync(resolve(process.cwd(), "src/lib/offline-queue.ts"), "utf8");

  it("route.tsx: adopt ← القايمة المحفوظة ← قراءة الأرصدة", () => {
    const adopt = route.indexOf("await adoptSavedInvoice(qc, user.id, saved, items)");
    const list = route.indexOf("await rememberLocalInvoice(user.id, saved)");
    const balances = route.indexOf("refreshBalancesNow(qc);", adopt);
    expect(adopt).toBeGreaterThan(-1);
    expect(list).toBeGreaterThan(adopt);
    expect(balances).toBeGreaterThan(list);
    // والتعديل كمان بيكتب القايمة، مش نسخة الفاتورة بس.
    expect(route.indexOf("await rememberLocalInvoice(user.id, saved)", list + 1)).toBeGreaterThan(list);
  });

  it("offline-queue.ts: send بتستنى تخلص، وبعدها سطر الطابور يتمسح", () => {
    const send = queue.indexOf("await withDeadline(\n          withServerBranch(entry.branchId, () => cancelWhenOffline(send(invoice, entry.items, entry.localId, entry.extraPayment), isOnline), undefined, entry.companyId),");
    const cleared = queue.indexOf("change((list) => list.filter((q) => q.localId !== entry.localId));", send);
    expect(send).toBeGreaterThan(-1);
    expect(cleared).toBeGreaterThan(send);
  });
});
