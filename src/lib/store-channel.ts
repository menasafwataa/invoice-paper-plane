/**
 * أي متجر تخصّه النسخة دي.
 *
 * نسخة المتجر ما بتثبتش ملفات APK بنفسها: التحديث بييجي من المتجر. عشان كده الإذن
 * REQUEST_INSTALL_PACKAGES مش موجود في نسخة أمازون، والمسار اللي بينزّل ملف ويعرضه على مثبّت
 * أندرويد ما ينفعش يشتغل فيها. الاعتماد على كشف المتجر وقت التشغيل لوحده مش كفاية: لو أندرويد
 * ما قالش مصدر التثبيت (تثبيت يدوي أو متجر بيسجّل اسم حزمة تانية)، التطبيق كان هيرجع لمسار
 * تنزيل الـAPK ويفشل.
 *
 * فالنسخة بتعرف متجرها وقت البناء (VITE_STORE، بيتحط في مسار أمازون جوه build.sh)، وده بيغلب
 * أي كشف وقت التشغيل.
 */
export type StoreChannel = "amazon" | "play" | "";

/** المتجر اللي اتبنت النسخة له، أو "" للنسخة المباشرة. */
export function buildStoreChannel(): StoreChannel {
  const value = String(import.meta.env["VITE_STORE"] ?? "").trim().toLowerCase();
  return value === "amazon" || value === "play" ? value : "";
}

/** نسخة المتجر هي نسخة متجرها دايماً؛ النسخة المباشرة بتسأل أندرويد عن مصدر التثبيت. */
export function storeCopyOf(detected: string | undefined): StoreChannel {
  const built = buildStoreChannel();
  if (built) return built;
  return detected === "amazon" || detected === "play" ? detected : "";
}

/**
 * هل محتاج إذن «تثبيت تطبيقات غير معروفة»؟ نسخة المتجر لأ، لأن تحديثها من المتجر.
 * ده الإذن اللي اتشال من نسخة أمازون.
 */
export function needsInstallerPermission(store: StoreChannel): boolean {
  return store === "";
}
