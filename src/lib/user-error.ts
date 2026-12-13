/**
 * A message that is safe to put in front of an Arabic screen.
 *
 * The app's own errors are written in Arabic for the man reading them («الملف مش نسخة احتياطية»،
 * «الاسم موجود بالفعل»). An error that comes back from the server or from a library is English
 * technical text — «new row violates row-level security policy» — and showing it to him is noise he
 * cannot act on. An Arabic message passes through untouched; anything else becomes the screen's own
 * sentence, and the original goes to the console so a screenshot of the phone still leads to it.
 */
export function userMessage(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const text = raw.trim();
  if (!text) return fallback;
  if (/[\u0600-\u06FF]/.test(text)) return text;
  console.warn("[user-error]", text);
  return fallback;
}
