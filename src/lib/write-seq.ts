/**
 * **بصمة الكتابة المحفوظة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * `dbWriteSeq()` في `db-write-through.ts` عدّاد في الرام بس — بيبدأ من صفر مع كل فتحة للبرنامج،
 * فما ينفعش يكون بصمة لملخص محفوظ: بعد إعادة التشغيل الرقم يبان «مطابق» وهو مش مطابق.
 *
 * ده عدّاد **بيتخزن**، بيتزوّد مع كل كتابة في مخزن الجهاز (`noteDbWrite`). أي ملخص/خريطة محسوبة
 * بتتحفظ مع بصمة وقت حسابها، والقراءة بتستخدمها بس لو البصمة المحفوظة = البصمة الحالية. يعني
 * أي حفظ جديد (فاتورة، تعديل، حذف، استعادة) بيلغي أي رقم محفوظ اتولد قبله — من غير ما حد يفتكر
 * ينادي إبطال.
 *
 * تكلفة الزيادة: كتابة نص صغير في localStorage مع كل كتابة مستند. الكتابة بتحصل مرة لكل مستند
 * (مش مع كل ضغطة زرار)، وهي أرخص من إعادة حساب أرقام الرئيسية أو قراءة كل بنود الشراء.
 */
const keyOf = (userId: string) => `wseq:v1:${userId}`;

export function persistedWriteSeq(userId: string | null | undefined): number {
  if (!userId || typeof localStorage === "undefined") return 0;
  try {
    const raw = localStorage.getItem(keyOf(userId));
    const n = Number(raw ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function bumpPersistedWriteSeq(userId: string | null | undefined): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(keyOf(userId), String(persistedWriteSeq(userId) + 1));
  } catch {
    // التخزين رفض: البصمة ما اتزوّدتش، فالملخص القديم هيتحسب قديم ويتقرا من جديد. أأمن من العكس.
  }
}
