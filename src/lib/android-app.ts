/**
 * لينك تنزيل البرنامج — القناة الرسمية بقت **متجر أمازون** (قرار مينا، ٨ ديسمبر ٢٠٢٦).
 *
 * كان بيوجّه لصفحة إصدارات GitHub، وآخر إصدار عليها ١٣ ديسمبر ٢٠٢٦ (نسخة عصر 1.6.11): أي حد
 * بينزّل من اللينك ده كان بياخد نسخة قديمة، والتركيب فوق نسخة أحدث بيترفض. الرابط اللي في كابشن
 * التيك توك ولينك «نزّل البرنامج» في شاشة الدخول كلهم بيقروا من هنا.
 */
export const AMAZON_STORE_URL = "https://www.amazon.com/gp/mas/dl/android?p=com.almandoub.app";

/** الاسم القديم، بنفس المعنى الجديد: أي لينك تنزيل للمستخدم بيروح للمتجر الرسمي. */
export const ANDROID_APK_URL = AMAZON_STORE_URL;

/** جوه تطبيق الأندرويد نفسه مابنعرضش لينك تحميل الأندرويد. */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}
