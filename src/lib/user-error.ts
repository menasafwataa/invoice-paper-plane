/**
 * A message that is safe to put in front of an Arabic screen.
 *
 * The app's own errors are written in Arabic for the man reading them («الملف مش نسخة احتياطية»،
 * «الاسم موجود بالفعل»). An error that comes back from the server or from a library is English
 * technical text — «new row violates row-level security policy» — and showing it to him is noise he
 * cannot act on. An Arabic message passes through untouched; anything else becomes the screen's own
 * sentence, and the original goes to the console so a screenshot of the phone still leads to it.
 */
import { humanError } from "@/lib/screen-text";

export function userMessage(error: unknown, fallback: string): string {
  /**
   * **جملة عربية فيها أثر تقني مش جملة عربية** (٢٣ ديسمبر ٢٠٢٦): «error code: 1016» و
   * «upstream_unreachable» وصلوا للشاشة ملزوقين في نصوص عربية. `screenText` بتشيل القطع التقنية
   * من الجملة العربية، وبترجّع جملة الشاشة لما النص كله مش عربي.
   */
  return humanError(error, fallback);
}
