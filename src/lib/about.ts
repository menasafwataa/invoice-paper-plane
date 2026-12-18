import { AMAZON_STORE_URL } from "./android-app";
import versionName from "../../android-apk/VERSION_NAME?raw";

/**
 * رقم نسخة البرنامج اللي بيظهر في «عن البرنامج».
 *
 * مصدر واحد: `android-apk/VERSION_NAME` — نفس الملف اللي `android-apk/build.sh` بيكتب منه
 * `versionName` في `android/app/build.gradle` وقت البناء. كان مكتوب هنا ثابت `1.6.11`، فالشاشة
 * كانت بتقول 1.6.11 والبرنامج 1.6.40 (مني، 15 ديسمبر 2026).
 */
export const APP_VERSION_NAME = versionName.trim();

/** صفحة المندوب على فيسبوك: وجهة واحدة للبرنامج كله (شاشة «عن البرنامج» والدعم). */
export const FACEBOOK_PAGE_URL = "https://www.facebook.com/profile.php?id=1459765480562116";

/** حسابات المندوب على السوشيال. كلها صفحات الحساب نفسه، مش بوست معيّن. */
export const SOCIAL_LINKS = [
  { key: "tiktok", name: "تيك توك", handle: "@almandoubapp", url: "https://www.tiktok.com/@almandoubapp" },
  {
    key: "facebook",
    name: "فيسبوك",
    handle: "برنامج مندوبي المبيعات",
    url: FACEBOOK_PAGE_URL,
  },
  { key: "instagram", name: "إنستجرام", handle: "@almandoubapp", url: "https://www.instagram.com/almandoubapp/" },
  // قناة يوتيوب «ايس جولد» — طلب مينا ١٧ ديسمبر ٢٠٢٦.
  { key: "youtube", name: "يوتيوب — ايس جولد", handle: "@icegoldapp", url: "https://www.youtube.com/@icegoldapp" },
] as const;

/**
 * روابط التحميل — قسم لوحده، مش مع السوشيال.
 *
 * أمازون هنا بنفس اللينك اللي زرار «نزّل البرنامج» بيفتحه (`ANDROID_APK_URL` = `AMAZON_STORE_URL`)،
 * عشان ما يبقاش للبرنامج لينكين تحميل مختلفين.
 */
export const DOWNLOAD_LINKS = [
  {
    key: "amazon",
    name: "تحميل من أمازون",
    handle: "متجر أمازون — أندرويد",
    url: AMAZON_STORE_URL,
  },
] as const;
