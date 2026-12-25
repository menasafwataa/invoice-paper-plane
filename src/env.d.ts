/// <reference types="vite/client" />

/**
 * مفاتيح البناء اللي البرنامج بيقراها. `VITE_ADS=off` هي نسخة أمازون (من غير إعلانات) — انظر
 * `android-apk/build.sh`. تعريفها هنا بيخلي القراءة `import.meta.env.VITE_ADS` قانونية للنوع،
 * وVite بيستبدلها وقت البناء فيقدر يشيل كود الإعلانات بالكامل من النسخة دي.
 */
interface ImportMetaEnv {
  readonly VITE_ADS?: string;
  readonly VITE_ADS_TRIAL?: string;
  readonly VITE_BUILD_TIME?: string;
  readonly VITE_COMMIT?: string;
  /** يفتح ترحيل الطابور المحلي (٢٤ ديسمبر ٢٠٢٦). مقفول افتراضيًا ومقفول في الـAPK دايمًا. */
  readonly VITE_QUEUE_MIGRATE?: string;
}

/** الـAPK بيتبني كـSPA (`APK_BUILD=1`)، والقايمة دي بتقول للكود يتعامل مع الصفحة كقالب. */
declare const __APK_SPA__: boolean | undefined;
/** علامة البناء: رقم النسخة + أول ٧ حروف من هاش الكوميت. بتتحقن وقت البناء. */
declare const __BUILD__: string | undefined;
/** وقت البناء بالـISO، بيتحقق من `vite.config.ts` — مش من متغيرات البيئة. */
declare const __BUILD_TIME__: string | undefined;
