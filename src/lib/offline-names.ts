/**
 * **اسم الصف على الجهاز: دالة واحدة** (٢٦ ديسمبر ٢٠٢٦، vc386).
 *
 * قياس حيّ على vc385: النسخة الاحتياطية بتطلع `_meta.missing = ["app_settings"]` و`complete: false`
 * على جهاز **فيه إعدادات محفوظة فعلًا**، والنسخة التلقائية اليومية ما بتحفظش ملف خالص. السبب:
 * - الشاشة بتحفظ الإعدادات بمفتاح كويري `["settings", activeCompanyId() ?? "none"]`، والكاتب
 *   (`writeSnapshotNow`) بيكتب الصف باسم `settings:none`.
 * - النسخة بتقرا `readOfflineEntry("settings")` — الاسم بلا لاحقة — فترجع فاضي في كل مرة.
 *
 * الحل: الكاتب والقارئ بيستخدموا **نفس الدالة** (`offlineEntryName`)، والقراءة بتحاول الاسم القديم
 * كمان (`offlineEntryAliases`) فصفوف مينا المخزّنة قبل التحديث تفضل مقروءة.
 */

/** اسم الصف لمفتاح كويري: `["invoices"]` → `invoices`، و`["settings","none"]` → `settings:none`. */
export function offlineEntryName(queryKey: readonly unknown[]): string {
  if (!Array.isArray(queryKey) || queryKey.length === 0) return "";
  const base = String(queryKey[0] ?? "");
  if (!base) return "";
  return queryKey.length === 1 ? base : `${base}:${queryKey.slice(1).map((part) => String(part)).join(":")}`;
}

/**
 * الأسماء اللي الصف الواحد ممكن يكون متخزّن بيها: الاسم الكامل الأول، وبعده القديم بلا لاحقة.
 * القديم بيتقرا وما بيتكتبش لوحده — الترحيل للخلف، مش مسح.
 */
export function offlineEntryAliases(name: string): string[] {
  const base = String(name).split(":")[0] ?? "";
  return base && base !== name ? [name, base] : [name];
}

/** اسم مرآة الإعدادات على الجهاز — نفس المفتاح اللي شاشة الإعدادات بتقرا بيه. */
export function settingsEntryName(companyId?: string | null): string {
  return offlineEntryName(["settings", companyId ?? "none"]);
}
