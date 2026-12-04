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
 * The four list screens the banner belongs to, and only them: the rep is reading a list and the strip
 * at the bottom is out of the way. A form, an invoice being written, the login screen and the settings
 * keep the full height of the phone.
 */
const BANNER_SCREENS = ["/", "/invoices", "/products", "/parties"];

/** The screen showing now, and whether something on it has taken the bottom of the screen. */
let screen = "";
let blocked = false;

let shown = false;

function sync(): void {
  const want = BANNER_SCREENS.includes(screen) && !blocked;
  if (want === shown) return;
  shown = want;
  call(want ? "showBanner" : "hideBanner");
}

/** Told by the app layout on every move, so the strip never survives onto a screen it does not belong to. */
export function setBannerScreen(pathname: string): void {
  screen = pathname;
  sync();
}

/**
 * A dialog over the list, or the keyboard for a field, owns the bottom of the screen. The banner is a
 * native strip under the page and cannot slide away from a keyboard, so it leaves until it closes.
 */
export function setBannerBlocked(value: boolean): void {
  if (blocked === value) return;
  blocked = value;
  sync();
}

/**
 * A natural break: a task is finished and the rep is moving to the next screen. The app shows an ad
 * only if one is loaded and only once every few minutes; otherwise this is a no-op.
 */
export function interstitialAtBreak(): void {
  call("showInterstitial");
}
