import { dropLocalQueued, readQueue } from "./offline-queue";
import { logBoundaryError } from "./boundary-log";
import { flushPendingLocalInvoices, rememberLocalInvoice } from "./invoice-cache";
import { pendingAsInvoices } from "./pending";
import { isLocalOnly } from "./local-only";
import type { Invoice } from "./types";

/**
 * **الطابور المحلي بيتحوّل نسخة جهاز وبيتفضّى** (٢٠ ديسمبر ٢٠٢٦، مينا: «أدوس حفظ ما حفظش»).
 *
 * في الشركة ذات المستخدم الواحد مفيش إرسال (`flushQueue` بترجع فورًا)، فكل فاتورة كانت بتفضل في
 * طابور localStorage **للأبد**: الفاتورة ٢٠ سطر ≈ ٤ كيلو، والسعة ~٥ ميجا ⇒ ٥٠٠–٨٠٠ فاتورة وبعدها
 * `setItem` بترفض، وكل حفظ محلي بيفشل — السند والمصروف والعميل مش السند بس.
 *
 * القاعدة هنا: المستند بيتحوّل نسخة الجهاز (اللي الشاشات بتقرا منها أصلاً) **وبعدها** بيتشال من
 * الطابور. لو الكتابة فشلت، الصف يفضل في الطابور ونتحاول تاني — مفيش صف بيتمسح قبل ما نسخته تثبت.
 *
 * الدفعات ٥٠ صف عشان فتح البرنامج ما يعلّقش على ٥٠٠ صف، والترتيب من الأقدم للأحدث: أقدم المستندات
 * أول ما بيتنقل، فهي أبعد حاجة عن الشاشة اللي قدامه.
 */
export const COMPACT_BATCH = 50;

/**
 * **الترحيل ما بيشتغلش مع الفتح** (٢٠ ديسمبر ٢٠٢٦، مينا: البرنامج بيقفل لوحده بعد كل التعديلات).
 *
 * ترحيل الطابور بيحرّك مئات المستندات (كل واحد ببنوده) في الخلفية أول ما البرنامج يفتح — شغل
 * متزامن على الـmain thread وقفزة ذاكرة في أسوأ لحظة. اتقفل في بناء الرجوع: الطابور بيفضل زي ما
 * هو، والصفوف القديمة بتتعامل زي الأول بالظبط (`pendingAsInvoices` زي ما هي). لو احتجناه بعدين،
 * يبقى بزرار في الإعدادات وبإذن المستخدم.
 */
export const COMPACT_ON_START = false;

export async function compactLocalQueue(userId: string, batch = COMPACT_BATCH): Promise<number> {
  if (!userId || !isLocalOnly()) return 0;
  // **نفس فلتر `pendingAsInvoices` بالحرف**: تعديل فاتورة (`kind: "update"`) أو فاتورة اتقال إنها
  // اتبعتت (`invoiceSent`) مش مستند جديد، ومكانهم في الطابور مش هنا. الفلترة المتطابقة هي اللي
  // بتضمن إن الصف اللي بيتكتب نسخة الجهاز هو نفسه الصف اللي بيتشال من الطابور — لو الاتنين
  // اختلفوا، تعديل لسه ما اتحفظش يتمسح من الطابور وتضيع الفاتورة المعدّلة.
  const local = readQueue(userId).filter((q) => q.local && q.kind !== "update" && !q.invoiceSent);
  if (local.length === 0) return 0;
  const take = local.slice(0, batch);
  // الصفوف مربوطة بالـid، مش بالترتيب: أي فلتر في `pendingAsInvoices` ما ينفعش يزحّف الصفوف.
  const rows = new Map<string, Invoice>(
    (pendingAsInvoices(take) as unknown as Invoice[]).map((row) => [row.id, row] as const),
  );
  const moved: string[] = [];
  for (const entry of take) {
    const row = rows.get(entry.localId);
    if (!row?.id) continue;
    try {
      // نسخة الجهاز الأول: نفس القايمة اللي شاشة الفواتير وكشف الطرف بيقروا منها.
      await rememberLocalInvoice(userId, row);
      moved.push(entry.localId);
    } catch {
      // الكتابة فشلت: الصف يفضل في الطابور، وما بنمسحش حاجة.
    }
  }
  if (moved.length === 0) return 0;
  // الطابور بيتكتب مرة واحدة للدفعة. لو التخزين رفض، الصفوف تفضل زي ما هي ونتحاول بعدين
  // (والرجوع بـ0 بيوقف الحلقة بدل ما تعيد نفس الدفعة ٤٠ مرة).
  return dropLocalQueued(userId, moved) ? moved.length : 0;
}

/**
 * **صف واحد من الطابور بيتطبّق على قاعدة الجهاز فورًا** (٢٥ ديسمبر ٢٠٢٦، قياس مينا: فاتورتين →
 * ريلود → واحدة بس في `entries`، و`doc_counts` = 0 و`home_summary` = {}).
 *
 * الحفظ في الوضع المحلي بيدخل الطابور بس (`enqueueInvoice`) وبينتقل للقايمة في دورة ترحيل مقطوعة
 * (`COMPACT_ON_START = false`)، فكل قارئ لقاعدة الجهاز — العدادات، ملخص الرئيسية، صفحة الفاتورة،
 * العهدة — بيشوف صفر أو رقم قديم، والقايمة بس هي اللي بتقرا من الكاش فبتعرض المستند.
 *
 * الدالة دي بتعمل الصف الواحد **في نفس لحظة الحفظ** (await، مش مؤقت): نسخة الجهاز الأول، وبعد ما
 * تثبت بس بيتشال من الطابور. لو الكتابة فشلت الصف يفضل في الطابور — مفيش مستند بيتمسح.
 */
export async function applyQueuedLocally(userId: string, localId: string): Promise<boolean> {
  if (!userId || !localId) return false;
  const entry = readQueue(userId).find((q) => q.localId === localId);
  if (!entry) return false;
  if (entry.kind === "update" || entry.invoiceSent) return false;
  const row = (pendingAsInvoices([entry]) as unknown as Invoice[])[0];
  if (!row?.id) return false;
  try {
    await rememberLocalInvoice(userId, row);
    /**
     * **المستند بيتكتب تحت المعرّف اللي الشاشة هتقرا بيه كمان** (٢٩ ديسمبر ٢٠٢٦).
     *
     * صف الطابور معرّفه `localId` (مفتاح الحفظ)، والفاتورة نفسها ليها `invoice.id`. لما الاتنين
     * يختلفوا، المستند بيتكتب تحت `invoice:<localId>` والشاشة تفتح `invoice:<id>` فتقول «الفاتورة
     * مش موجودة على الجهاز» — نفس الشكوى المقاسة. الكتابة التانية صف صغير، وممنوعة توقف الحفظ.
     */
    const realId = String((entry.invoice as { id?: string | null } | undefined)?.id ?? "");
    if (realId && realId !== row.id) {
      await rememberLocalInvoice(userId, { ...row, id: realId }).catch(() => undefined);
    }
    /**
     * **القوايم بتتكتب دلوقتي، مش على مؤقت** (٢٥ ديسمبر ٢٠٢٦، قياس المراجع: فاتورة محفوظة موجودة
     * في `invoices_full` بس ومش في `invoices:owner` اللي القايمة بتقرا منه، و`doc_counts` بيعدّ
     * واحدة من تلاتة).
     *
     * `rememberLocalInvoice` بتكتب صف الفاتورة فورًا، والقوايم بتتأجّل لـ`setTimeout(0)` — وأي
     * تنقّل أو ريلود قبل المؤقت بيضيّع الصف من القوايم. النداء ده بيستنى الكتابة قبل ما الصف يتشال
     * من الطابور، فمفيش لحظة يكون فيها المستند مش في القايمة ولا في الطابور.
     */
    // الحفظ ما بيستناش القوايم: صف المستند مكتوب فوق، والقوايم بتلحق في الخلفية (٢٦ ديسمبر ٢٠٢٦).
    await flushPendingLocalInvoices({ background: true });
  } catch (e) {
    /**
     * **الفشل ما يعدّيش في السكات** (٢٨ ديسمبر ٢٠٢٦، الوالد: «حفظ بيفشل في السكات»). النداء ده
     * بيرجّع `false` لما كتابة المستند تفشل (مثلًا `InvoiceWithoutItemsError` لما الصف ييجي بلا
     * بنود) — والشاشة كانت بتكمّل وتقول «اتحفظت»، والفاتورة تفضل بلا مستند على الجهاز. السطر ده
     * بيسجّل السبب في سجل الأخطاء اللي على الجهاز، واللي بينادي بيعلّم الفاتورة «ناقصة نسخة».
     */
    logBoundaryError(e, `apply-queued:${localId}`);
    return false;
  }
  return dropLocalQueued(userId, [localId]);
}
