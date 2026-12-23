/**
 * The text to show a person when a save fails.
 *
 * Supabase answers with a plain object ({ message, code, details }), not an Error, so
 * `error instanceof Error` hides the real reason behind a generic "مقدرتش أحفظ". This reads the
 * message off either shape and keeps the code, so a failure is reportable.
 */
export function errorText(error: unknown, fallback: string): string {
  const e = error as { message?: unknown; code?: unknown; details?: unknown } | null | undefined;
  const message = typeof e?.message === "string" ? e.message.trim() : error instanceof Error ? error.message.trim() : "";
  const code = typeof e?.code === "string" && e.code ? ` [${e.code}]` : "";
  const details = typeof e?.details === "string" && e.details.trim() ? ` — ${e.details.trim()}` : "";
  return message ? `${message}${code}${details}` : fallback;
}

/** A failure the person can act on, in Arabic, with the database's own code kept for support. */
export function errorHint(error: unknown): string {
  const e = error as { message?: unknown; code?: unknown } | null | undefined;
  const message = typeof e?.message === "string" ? e.message : "";
  const code = typeof e?.code === "string" ? e.code : "";
  const raw = errorText(error, "");

  // **مفيش SQL ولا أسماء جداول في وش صاحب المحل** (٢٣ ديسمبر ٢٠٢٦): الجمل اللي كانت بتقوله
  // «شغّل ملف الـ SQL في محرر SQL» بتفضح البرنامج ومحدش بيعملها. التفاصيل الخام في الكونسول.
  const support = "الخدمة دي لسه مش جاهزة — كلّم الدعم";
  if (code === "PGRST205" || code === "42P01" || /could not find the table/i.test(message)) {
    console.warn("[error]", raw);
    return support;
  }
  if (code === "42501" || /row-level security/i.test(message)) {
    console.warn("[error]", raw);
    return "مش مسموح لك بالإجراء ده — كلّم صاحب الحساب";
  }
  if (code === "23502") return "فيه خانة مطلوبة فاضية — كمّل البيانات وجرّب تاني";
  if (code === "PGRST204" || /column .* does not exist|could not find the .* column/i.test(message)) {
    console.warn("[error]", raw);
    return support;
  }
  if (raw) console.warn("[error]", raw);
  return "تعذر الحفظ — جرّب تاني، ولو اتكررت كلّم الدعم";
}
