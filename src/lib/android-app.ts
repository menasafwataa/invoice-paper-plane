/**
 * لينك نسخة الأندرويد — ده اللي بيتكتب في كابشن التيك توك، فلازم يكون قصير وثابت.
 *
 * بنستخدم `releases/latest/download/<asset>` مش رابط نسخة بعينها: جيت هب بيحوّله دايماً
 * لآخر نسخة منشورة، والملف اسمه ثابت (`app-release.apk`) في كل النسخ. كده اللينك ما بيموتش
 * لما ننزّل نسخة جديدة، ومالوش رقم إصدار يتغيّر كل مرة.
 */
export const ANDROID_APK_URL =
  "https://github.com/menasafwataa/Almandoub-app/releases/latest/download/app-release.apk";

/** جوه تطبيق الأندرويد نفسه مابنعرضش لينك تحميل الأندرويد. */
export function isNativeApp(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return !!cap?.isNativePlatform?.();
}
