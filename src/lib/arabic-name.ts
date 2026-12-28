/**
 * توحيد الاسم العربي — **موديول محايد** (٢٨ ديسمبر ٢٠٢٦).
 *
 * كان عايش جوه `party-search` (فهرس العملاء)، وأي شاشة أو دالة بتقرا الاسم كانت بتسحب فهرس العملاء
 * معاها. ده اللي خلّى شاشة بحث الأصناف تحمّل موديول العملاء وهي مالهاش دعوة بيه — والبوابة شافت
 * الستاك بيعدّي عليه. الدالة نفسها ما بتحتاجش أي حاجة من الفهرس، فمكانها هنا.
 *
 * `party-search` بيعيد تصديرها، فكل استيراد قديم لسه شغال.
 */
export function normalizeArabicName(text: string): string {
  let raw: string;
  try {
    raw = String(text ?? "");
  } catch {
    return "";
  }
  return raw
    .replace(/[\u064B-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ئ/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}
