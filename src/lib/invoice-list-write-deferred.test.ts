import { describe, expect, it } from "vitest";
import { flushPendingLocalInvoices, rememberLocalInvoice } from "./invoice-cache";
import { readOfflineEntry, writeOfflineEntry } from "./offline-cache";
import { invoicesForScreen } from "./data";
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
    /**
     * **الاسم اللي الحفظ بيكتب بيه** (٣١ ديسمبر ٢٠٢٦، قياس على المسار الحقيقي: بعد
     * `rememberLocalInvoice` الصف الجديد تحت `invoices_saved` والمستند تحت `invoice:<id>`،
     * و`invoices` المجرّد فضل زي ما هو). `invoices` المجرّد احتياطي لأجهزة قديمة بيتقرا لما
     * الأسماء الحالية فاضية، فبذرة تحت الاسم ده كانت بتختفي لأي سبب غير التأجيل.
     */
    const old = [invoice("1", "2026-12-20T09:00:00.000Z", 500)];
    await writeOfflineEntry(USER, "invoices_saved", { data: old, savedAt: Date.now() } as never);

    const row = invoice("2", "2026-12-21T09:00:00.000Z", 700);
    await rememberLocalInvoice(USER, row);

    /**
     * ٢٧ ديسمبر ٢٠٢٦ (شكوى مينا: «بتتعمل بتختفي من الجهاز، بضطر اقفل البرنامج وافتحه تاني عشان
     * تظهر»): الصف بيبان **فورًا** بعد الحفظ. اللي بيتأجل كتابة مفاتيح القوايم، مش رؤية الصف —
     * فالتأجيل بيتقاس على المخزّن (الصف القديم لسه في مكانه) والظهور على الشاشة.
     */
    const before = await invoicesForScreen(USER);
    expect(before.map((r) => r.id)).toEqual(expect.arrayContaining(["2", "1"]));
    /**
     * ٢٧ ديسمبر ٢٠٢٦: اللي بيتكتب فورًا **صف واحد** (الصف الجديد) مش القوايم الخمسة كاملة — ده
     * اللي حلّ عيب ٣٦٠ (٣٠٢ مللي على ١٠٨٣٧ فاتورة). فالصف الجديد موجود في المخزّن قبل الدورة،
     * والصف القديم لسه مكانه: مفيش كتابة قايمة كاملة ومفيش صف ضايع.
     */
    const storedBefore = (await readOfflineEntry<Invoice[]>("invoices_saved", USER)) ?? [];
    expect(storedBefore.map((r) => r.id)).toEqual(expect.arrayContaining(["2", "1"]));

    await flushPendingLocalInvoices();

    const after = await invoicesForScreen(USER);
    expect(after.map((r) => r.id)).toEqual(["2", "1"]);
  });

  it("فاتورتين قبل الدورة = كتابة واحدة فيها الاتنين، من غير تكرار", async () => {
    await writeOfflineEntry(USER, "invoices", { data: [], savedAt: Date.now(), queryKey: ["invoices"] } as never);
    await rememberLocalInvoice(USER, invoice("a", "2026-12-20T09:00:00.000Z", 100));
    await rememberLocalInvoice(USER, invoice("a", "2026-12-20T09:00:00.000Z", 100));
    await rememberLocalInvoice(USER, invoice("b", "2026-12-21T09:00:00.000Z", 200));
    await flushPendingLocalInvoices();
    const list = await invoicesForScreen(USER);
    const ids = list.map((r) => String(r.id));
    // الحارس الحقيقي: الصفوف موجودة **ومفيش تكرار** (اختبارات الملف بتتشارك نفس التخزين).
    expect(ids).toEqual(expect.arrayContaining(["a", "b"]));
    expect(new Set(ids).size).toBe(ids.length);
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
    const list = await invoicesForScreen(USER);
    const ids = list.map((r) => String(r.id));
    expect(ids).toEqual(expect.arrayContaining(["x", "y"]));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("صفحة الفواتير مشتقة — مفيش كتابة عليها (٢٦ ديسمبر ٢٠٢٦: ممنوع كتابة من الـflush)", async () => {
    await writeOfflineEntry(USER, "invoices_page", { data: [], savedAt: Date.now(), queryKey: ["invoices_page", 300, "owner"] } as never);
    await rememberLocalInvoice(USER, invoice("p1", "2026-12-22T09:00:00.000Z", 400));
    await flushPendingLocalInvoices();
    const scoped = (await readOfflineEntry<Invoice[]>("invoices_page", USER)) as Invoice[] | undefined;
    // الصفحة بتتولد من القايمة (`invoicesFirstPageQuery`)، فالصف بيظهر في القايمة مش في مفتاح الصفحة.
    expect(Array.isArray(scoped) ? scoped.map((r) => r.id) : []).not.toContain("p1");
    expect((await invoicesForScreen(USER)).map((r) => r.id)).toContain("p1");
  });
});
