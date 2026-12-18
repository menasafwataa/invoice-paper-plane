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

  if (code === "PGRST205" || /could not find the table/i.test(message)) {
    return `الجدول مش موجود في قاعدة البيانات — شغّل ملف الـ SQL بتاعه مرة واحدة${raw ? ` (${raw})` : ""}`;
  }
  if (code === "42P01") {
    return `الجدول مش موجود في قاعدة البيانات — شغّل ملف الـ SQL بتاعه مرة واحدة (${raw})`;
  }
  if (code === "42501" || /row-level security/i.test(message)) {
    return `الصلاحيات مش مسمحة للعملية دي — صلاحيات الجدول (RLS) ناقصة في قاعدة البيانات (${raw})`;
  }
  if (code === "23502") {
    return `فيه خانة مطلوبة فاضية في الجدول (${raw})`;
  }
  if (code === "PGRST204" || /column .* does not exist|could not find the .* column/i.test(message)) {
    return `الجدول في قاعدة البيانات ناقصه خانة — شغّل ملف الـ SQL بتاعه تاني (${raw})`;
  }
  return raw;
}
