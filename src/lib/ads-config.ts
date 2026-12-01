/**
 * AdMob placeholders. Fill these after creating the AdMob account (no code changes needed elsewhere).
 * Ads run only in the native Android app (Capacitor); the web/PWA never shows them.
 * The values below are Google's public TEST ids: safe for development, they earn nothing.
 * Never click your own live ads.
 */
export const ADMOB = {
  enabled: false, // set true only after the live ids below are filled
  appId: "ca-app-pub-3940256099942544~3347511713", // TEST app id. Replace with yours (also in android/app/src/main/AndroidManifest.xml)
  bannerUnitId: "ca-app-pub-3940256099942544/6300978111", // TEST banner
  interstitialUnitId: "ca-app-pub-3940256099942544/1033173712", // TEST interstitial
  /** Where ads must never appear: while creating/printing an invoice. */
  neverOn: ["/new-invoice", "/invoice/", "/statement/"],
} as const;

/** True when a banner may be shown on this path. */
export function adsAllowedOn(pathname: string): boolean {
  if (!ADMOB.enabled) return false;
  return !ADMOB.neverOn.some((p) => pathname.startsWith(p));
}
