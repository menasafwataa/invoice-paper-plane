import { describe, expect, it } from "vitest";
import { flushPendingLocalInvoices, rememberLocalInvoice } from "./invoice-cache";
import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import type { Invoice } from "./types";

const USER = "u-defer";

/**
 * **قوايم الجهاز بتتكتب بعد الحفظ، مش جواه** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٦٠).
 *
 * مينا: «بدوس حفظ التعديل معلق وتجميد» و«نافذة الدفع حفظ ← تجميد». السبب في الدالة المشتركة:
 * `rememberLocalInvoice` كانت بتقرا وتكتب خمس قوايم كاملة (كل الفواتير) قبل ما الحفظ يرجع —
 * ٣٠٢ مللي في القياس على ١٠٨٣٧ فاتورة، والـ`await` عليها في `route.tsx` بيثبت الشاشة.
 *
 * الحارس ده بيمسك الحالتين: الصف **مش** بيتكتب في القايمة قبل ما الدالة ترجع (مسار الحفظ خفيف)،
 * وبيتكتب فيها بعد الدورة الخلفية (مفيش صف بيضيع).
 */
describe("كتابة قوايم الجهاز بعد الحفظ", () => {
  it("الحفظ بيرجع قبل ما القايمة تتكتب، والدورة الخلفية بتكتب الصف", async () => {
    const old = [invoice("1", "2026-12-20T09:00:00.000Z", 500)];
    await writeOfflineEntry(USER, "invoices_full", { data: old, savedAt: Date.now(), queryKey: ["invoices_full"] } as never);

    const row = invoice("2", "2026-12-21T09:00:00.000Z", 700);
    await rememberLocalInvoice(USER, row);

    const before = (await readOfflineEntry<Invoice[]>("invoices_full", USER)) as Invoice[];
    expect(before.map((r) => r.id)).toEqual(["1"]);

    await flushPendingLocalInvoices();

    const after = (await readOfflineEntry<Invoice[]>("invoices_full", USER)) as Invoice[];
    expect(after.map((r) => r.id)).toEqual(["2", "1"]);
  });

  it("فاتورتين قبل الدورة = كتابة واحدة فيها الاتنين، من غير تكرار", async () => {
    await writeOfflineEntry(USER, "invoices", { data: [], savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await rememberLocalInvoice(USER, invoice("a", "2026-12-20T09:00:00.000Z", 100));
    await rememberLocalInvoice(USER, invoice("a", "2026-12-20T09:00:00.000Z", 100));
    await rememberLocalInvoice(USER, invoice("b", "2026-12-21T09:00:00.000Z", 200));
    await flushPendingLocalInvoices();
    const list = (await readOfflineEntry<Invoice[]>("invoices", USER)) as Invoice[];
    expect(list.map((r) => r.id)).toEqual(["b", "a"]);
  });
});

function invoice(id: string, created_at: string, total: number): Invoice {
  return { id, number: id, invoice_type: "cash_sale", party_id: null, party_name: null, total, paid_amount: 0, created_at } as unknown as Invoice;
}

/**
 * **الكتابة بالدور، والصفحة بمفتاحها** (٢٦ ديسمبر ٢٠٢٦، قياس المراجع على vc363: فاتورتين ورا بعض،
 * بعد الريلود واحدة بس — والكاش فيه الاتنين، والقايمة بتعرض مستند واحد).
 *
 * حارسين: (١) نداء الكتابة التاني **ما يرجعش قبل ما يكتب** (كان `if (listFlushRunning) return`)،
 * (٢) صفحة الفواتير بتتكتب بالمفتاح اللي الشاشة بتقرا بيه (`invoices_page:300:<scope>`).
 */
describe("الكتابة بالدور + مفتاح صفحة الفواتير", () => {
  it("نداءين متزامنين بيكتبوا الاتنين، مش واحد", async () => {
    await writeOfflineEntry(USER, "invoices", { data: [], savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await rememberLocalInvoice(USER, invoice("x", "2026-12-20T09:00:00.000Z", 250));
    const first = flushPendingLocalInvoices();
    await rememberLocalInvoice(USER, invoice("y", "2026-12-21T09:00:00.000Z", 300));
    const second = flushPendingLocalInvoices();
    await Promise.all([first, second]);
    const list = (await readOfflineEntry<Invoice[]>("invoices", USER)) as Invoice[];
    expect(list.map((r) => r.id).sort()).toEqual(["x", "y"]);
  });

  it("الصفحة بتتكتب بالمفتاح اللي الشاشة بتقرا بيه", async () => {
    // القايمة المصفّحة موجودة بالمفتاح اللي الشاشة بتقرا بيه، وفاضية.
    const scopedKey = { queryKey: ["invoices_page", 300, "owner"] } as never;
    await writeOfflineEntry(USER, "invoices_page", { data: [], savedAt: Date.now(), queryKey: ["invoices_page", 300, "owner"] } as never);
    await rememberLocalInvoice(USER, invoice("p1", "2026-12-22T09:00:00.000Z", 400));
    await flushPendingLocalInvoices();
    const scoped = (await readOfflineEntry<Invoice[]>("invoices_page", USER, scopedKey)) as Invoice[] | undefined;
    // قبل الإصلاح: الكتابة كانت بتحط الاسم المجرّد، والمفتاح اللي الشاشة بتقرا بيه يفضل فاضي.
    expect(Array.isArray(scoped) ? scoped.map((r) => r.id) : []).toContain("p1");
  });
});
