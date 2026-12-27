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
import { featureUnlocked, isPaid } from "./license";

type CapacitorBridge = {
  nativePromise?: (plugin: string, method: string, options?: unknown) => Promise<unknown>;
};

/**
 * إعلانات للتجربة: مفتاح وقت البناء وبس (VITE_ADS_TRIAL=1). مفيش زرار للمستخدم يطفي بيه الإعلانات،
 * ولا حاجة محفوظة على الجهاز تقدر تفتحها. النسخة اللي بتتوزّع بتتبني من غير المفتاح ده، فبتشوف الإعلانات
 * الحقيقية دايمًا؛ ومطور بيبني نسخة تجربة لما يحتاج يتأكد إن الشريط بيظهر.
 */
const TRIAL = import.meta.env["VITE_ADS_TRIAL"] === "1";

/**
 * نسخة أمازون بتتبني بـ`VITE_ADS=off` (انظر `android-apk/build.sh`): المتجر رفض النسخة اللي فيها
 * مكتبة إعلانات، فالنسخة دي لازم تكون من غير أي أثر — لا مكتبة، ولا معرّف، ولا نداء لـ`AdMob`
 * من الويب. المفتاح بيتقري وقت البناء، مش من الجهاز: مفيش طريقة يفتحه بها المستخدم.
 */
const ADS_BUILT_IN = import.meta.env.VITE_ADS !== "off";

/** هل النسخة دي فيها إعلانات أصلًا؟ (اختبار البناء بيتأكد إن الاتنين بيتعملوا صح) */
export function adsBuiltIn(flag: string | undefined = import.meta.env.VITE_ADS): boolean {
  return flag !== "off";
}

export function adsTrialOn(): boolean {
  return TRIAL;
}

/** تشغيل/قفل «إعلانات للتجربة». بيأثر في اللحظة، من غير ما يحتاج إعادة تشغيل. */
/** سياسة الإعلانات للـnative: نفس شرط الترخيص اللي بيحكم الشريط، عشان إعلان فتح التطبيق ما يخالفوش. */
export function applyAdsPolicy(): void {
  if (!ADS_BUILT_IN) return;
  const cap = bridge();
  if (!cap?.nativePromise) return;
  const allowed = adsAllowed();
  try {
    void cap.nativePromise("AdMob", "setAdsEnabled", { enabled: allowed }).catch(() => undefined);
  } catch {
    /* مش مشكلة: الإعلان مش سبب لفشل شاشة */
  }
  /**
   * **السياسة رجعت تسمح بالإعلان ⇒ الشريط يرجع في التو** (٢٧ ديسمبر ٢٠٢٦).
   *
   * الشريط كان بيتحكم فيه `sync()` بس، واللي بيتنادى مع تغيير الشاشة — فجهاز كان مدفوع واتقفل
   * (أو خلص اشتراكه) يفضل من غير إعلان لحد ما يتنقل لشاشة تانية، وأحيانًا لحد إعادة الفتح، لأن
   * `setAdsEnabled(false)` اللي اتخزن قبل كده بيفضل شغّال في الـnative. النداء هنا بيقفل الدورة.
   */
  if (!allowed) {
    shown = false;
    call("hideBanner");
    document.body.classList.remove("banner-on");
    return;
  }
  sync();
}

/** الجسر لوحده، من غير أي شرط ترخيص: محتاجين نوصل للـnative عشان نقوله الإعلانات مقفولة كمان. */
function bridge(): CapacitorBridge | undefined {
  if (!ADS_BUILT_IN) return undefined;
  if (!isNativeApp()) return undefined;
  const cap = (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor;
  return typeof cap?.nativePromise === "function" ? cap : undefined;
}

/** الإعلانات مسموحة؟ الترخيص المدفوع بيقفلها، إلا لو صاحب الجهاز شغّل وضع التجربة. */
function adsAllowed(): boolean {
  // نسخة من غير إعلانات: كل مسار الإعلان بيقف من أول خطوة.
  if (!ADS_BUILT_IN) return false;
  // نفس شرط الترخيص، بس بالمفتاح اللي في PAID_FEATURES (`noAds`) بدل `isPaid()` المجرّدة:
  // الميزة مسجّلة باسمها، فالكارت والحارس بيشوفوها.
  return !(featureUnlocked("noAds") && !adsTrialOn());
}

function ads(): CapacitorBridge | undefined {
  // A paid licence removes the ads: that is one of the things the subscription buys, so the whole
  // ad path stops at the door rather than hiding a banner that was already loaded.
  if (!adsAllowed()) return undefined;
  return bridge();
}

function call(method: string, then?: (value: unknown) => void): void {
  if (!ADS_BUILT_IN) return;
  const cap = ads();
  if (!cap?.nativePromise) return;
  try {
    void cap.nativePromise("AdMob", method, {}).then((v) => then?.(v)).catch(() => undefined);
  } catch {
    /* an ad is never a reason to fail the screen that asked for it */
  }
}

/** الشريط بيقول طوله بالسنتيمتر المنطقي، فالويب يعرف يسيب نفس المسافة لو احتاجها. */
function applyBannerHeight(value: unknown): void {
  try {
    const height = Number((value as { height?: number } | null)?.height ?? 0);
    if (!Number.isFinite(height) || height <= 0) return;
    document.documentElement.style.setProperty("--banner-h", `${Math.round(height)}px`);
  } catch {
    /* القياس مش ضروري: الشريط محجوز في الـnative على أي حال */
  }
}

/** The screen showing now, and whether something on it has taken the bottom of the screen. */
let screen = "";
let blocked = false;

let shown = false;

/**
 * Every screen carries the strip: a list he is reading, an invoice he is writing, the reports, the
 * settings, a statement. He asked for the same bottom edge everywhere, so what decides is no longer
 * which screen it is, but what is open on it. The empty path is the lock screen, which has nothing
 * to sell against.
 */
/**
 * الإعلان بيظهر على كل الشاشات (قرار صاحب الحساب)، ما عدا شاشة القفل: "" معناها التطبيق مقفول
 * ومفيش حاجة تتعلن جنبها. الشريط نفسه مش فوق المحتوى أصلًا، لأنه بيتحط تحت الـWebView فالويب بيفضل
 * أقصر بمقداره.
 */
function onBannerScreen(pathname: string): boolean {
  return pathname !== "";
}

function sync(): void {
  const want = onBannerScreen(screen) && !blocked;
  if (want === shown) return;
  shown = want;
  call(want ? "showBanner" : "hideBanner", want ? applyBannerHeight : undefined);
  // The strip sits outside the page: this class is what keeps the last row of buttons a finger's
  // width away from it, so a tap meant for "دفع" cannot land on the ad.
  document.body.classList.toggle("banner-on", want);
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

/**
 * **آخر محاولة تحميل إعلان، من الـSDK نفسه** (٢٥ ديسمبر ٢٠٢٦): النوع (بانر/بيني/app-open) · الوحدة ·
 * النتيجة · كود الخطأ · الوقت. بتتعرض في «عن البرنامج» عشان نفرّق بين عيب في البناء وحساب AdMob
 * مش جاهز أو «no fill» — من غير ما نطلب من حد log ولا كابل.
 */
export interface AdAttempt {
  type: string;
  unit: string;
  ok: boolean;
  detail: string;
  at: number;
}

export async function lastAdAttempt(): Promise<AdAttempt | null> {
  const bridge = (typeof window === "undefined" ? undefined : (window as unknown as { Capacitor?: CapacitorBridge }).Capacitor);
  if (!bridge?.nativePromise) return null;
  try {
    const res = (await bridge.nativePromise("AdMob", "getLastAttempt", {})) as
      | { type?: string; unit?: string; ok?: boolean; detail?: string; at?: string }
      | undefined;
    if (!res?.type) return null;
    return {
      type: String(res.type),
      unit: String(res.unit ?? ""),
      ok: res.ok === true,
      detail: String(res.detail ?? ""),
      at: Number(res.at ?? 0) || 0,
    };
  } catch {
    return null;
  }
}
