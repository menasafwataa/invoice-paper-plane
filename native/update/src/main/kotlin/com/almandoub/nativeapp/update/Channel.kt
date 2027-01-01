package com.almandoub.nativeapp.update

/**
 * **قناة التحديث**: مكان واحد بيتحدد فيه التطبيق بيقرا منه النسخ الجديدة.
 *
 * القاعدة: مفيش سيرفر. القناة ملف صغير على GitHub Pages (بضع مئات بايت)،
 * ولو الملف مش موجود بنقرا إصدارات GitHub نفسها.
 *
 * شكل الملف (`native-version.json`):
 * {
 *   "versionCode": 34,
 *   "versionName": "1.5.5",
 *   "apk": "https://.../almandoub-native-1.5.5-vc34.apk",   // مسار كامل أو نسبي للملف
 *   "sha256": "64 خانة سداسية عشرية",                        // اختياري بس مستحسن
 *   "size": 10485760,                                        // اختياري
 *   "notes": "اللي اتغيّر في النسخة دي"                      // اختياري
 * }
 *
 * وإصدارات GitHub: أي إصدار وسمه بيبدأ بـ`native-` وفيه ملف `.apk`.
 */
object Channel {
    const val OWNER = "menasafwataa"
    const val REPO = "Almandoub-app"
    const val MANIFEST_URL = "https://menasafwataa.github.io/Almandoub-app/native-version.json"
    const val RELEASES_URL = "https://api.github.com/repos/" + OWNER + "/" + REPO + "/releases?per_page=30"
    const val TAG_PREFIX = "native-"
    const val APK_ASSET = "app-release.apk"
}
