/** رقم نسخة البرنامج اللي بيظهر في «عن البرنامج». لازم يطابق versionName في android/app/build.gradle (فيه اختبار). */
export const APP_VERSION_NAME = "1.6.7";

/** حسابات المندوب على السوشيال. كلها صفحات الحساب نفسه، مش بوست معيّن. */
export const SOCIAL_LINKS = [
  { key: "tiktok", name: "تيك توك", handle: "@almandoubapp", url: "https://www.tiktok.com/@almandoubapp" },
  {
    key: "facebook",
    name: "فيسبوك",
    handle: "برنامج مندوبي المبيعات",
    url: "https://www.facebook.com/profile.php?id=1459765480562116",
  },
  { key: "instagram", name: "إنستجرام", handle: "@almandoubapp", url: "https://www.instagram.com/almandoubapp/" },
] as const;
