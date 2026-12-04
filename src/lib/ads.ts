/**
 * The ads in the Android app: a banner under the web view, and one full-screen ad at a break between
 * tasks. They live in android-apk/native/AdMobPlugin.java, and the ad IDs in AdMobIds.java.
 *
 * In a browser none of this exists and every call here does nothing, which is what keeps the site
 * ad-free. Inside the app a call is fire-and-forget on purpose: an ad that is slow, empty or broken
 * must never stand between the rep and his invoice, so nothing here waits for an answer and nothing
 * here throws.
 */
import { isNativeApp } from "./native-bridge";

type CapacitorBridge = {
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

function ads(): CapacitorBridge | undefined {
  if (!isNativeApp()) return undefined;
  const cap = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  return typeof cap?.nativePromise === "function" ? cap : undefined;
}

function call(method: string): void {
  const cap = ads();
  if (!cap?.nativePromise) return;
  try {
    void cap.nativePromise("AdMob", method, {}).catch(() => undefined);
  } catch {
    /* an ad is never a reason to fail the screen that asked for it */
  }
}

/**
 * The banner belongs to the main screen only: it is shown when that screen mounts and hidden when it
 * is left, so no other screen pays for it in height.
 */
export function showBanner(visible: boolean): void {
  call(visible ? "showBanner" : "hideBanner");
}

/**
 * A natural break: a task is finished and the rep is moving to the next screen. The app shows an ad
 * only if one is loaded and only once every few minutes; otherwise this is a no-op.
 */
export function interstitialAtBreak(): void {
  call("showInterstitial");
}
