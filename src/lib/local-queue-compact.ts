import { dropLocalQueued, readQueue } from "./offline-queue";
import { rememberLocalInvoice } from "./invoice-cache";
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

export async function compactLocalQueue(userId: string, batch = COMPACT_BATCH): Promise<number> {
  if (!userId || !isLocalOnly()) return 0;
  const local = readQueue(userId).filter((q) => q.local);
  if (local.length === 0) return 0;
  const take = local.slice(0, batch);
  const rows = pendingAsInvoices(take) as unknown as Invoice[];
  const moved: string[] = [];
  for (let i = 0; i < take.length; i += 1) {
    const entry = take[i];
    const row = rows[i];
    if (!entry || !row?.id) continue;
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
