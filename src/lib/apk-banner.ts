import { isNativeApp } from "@/lib/android-app";

const KEY = "apk-banner-dismissed";

/** أندرويد بس: ملف الـAPK مينفعش يتثبّت على آيفون. */
export function isAndroidBrowser(ua: string): boolean {
  return /Android/i.test(ua);
}

/** صفحات بيفتحها عملاء التاجر (لينك الطلب والخصوصية): مفيش سبب نقولهم ينزّلوا البرنامج. */
export function isPublicCustomerPath(path: string): boolean {
  return /^\/(order|privacy)(\/|$)/.test(path);
}

export function wasDismissed(): boolean {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function rememberDismissed(): void {
  try {
    localStorage.setItem(KEY, "1");
  } catch {
    /* بدون تخزين: البانر يظهر في الزيارة الجاية، مش مشكلة */
  }
}

/** البانر بيظهر في متصفح أندرويد بس، مش جوه البرنامج نفسه، ولو ما اتقفلش قبل كده. */
export function shouldShowApkBanner(env: { ua: string; path: string; native: boolean; dismissed: boolean }): boolean {
  return isAndroidBrowser(env.ua) && !env.native && !env.dismissed && !isPublicCustomerPath(env.path);
}

export function apkBannerVisibleNow(): boolean {
  if (typeof window === "undefined") return false;
  return shouldShowApkBanner({
    ua: navigator.userAgent || "",
    path: window.location.pathname,
    native: isNativeApp(),
    dismissed: wasDismissed(),
  });
}
