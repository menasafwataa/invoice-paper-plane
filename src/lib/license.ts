/**
 * النسخة المدفوعة: كود تفعيل بيتولد عندنا، والبرنامج بيتأكد منه على الجهاز نفسه.
 *
 * مفيش سيرفر ومفيش Google Play Billing: المندوب بيدفع فودافون كاش أو إنستاباي، إحنا بنبعتله كود،
 * وهو بيدخله مرة واحدة، والبرنامج يفضل مفعّل أوفلاين لحد تاريخ الانتهاء.
 *
 * الكود موقّع بتوقيع Ed25519: المفتاح الخاص عندنا بس وما بيدخلش البرنامج ولا الريبو، والبرنامج فيه
 * المفتاح العام بس. يعني فك الـ APK يطلّع مفتاح التحقق، مش مفتاح الإصدار، ومحدش يقدر يعمل كود لنفسه.
 * الكود مربوط برقم الموبايل وتاريخ الانتهاء وبصمة الجهاز، فمش بيشتغل على جهاز تاني ولا بعد تاريخه.
 *
 * شكل الكود: V2.<موبايل>.<تاريخ>.<توقيع>. أول جزء هو رقم الإصدار، والكود القديم (٣ أجزاء) مرفوض.
 *
 * القاعدة اللي بنمشي عليها: مفيش قفل على أي حاجة غير اللي في PAID_FEATURES، وهو قرار مينا
 * (٦ ديسمبر، mandoub-paid-version):
 * مدفوع: لينك طلب العميل، تعدد المستخدمين والمناديب، الأرباح والتقارير المتقدمة، الشيكات، الأمر
 * الصوتي، إزالة الإعلانات، النسخ الاحتياطي اليومي التلقائي، تعدد الشركات والفروع، تذكيرات واتساب.
 * مجاني: الفواتير، المخزون، الطباعة، النسخ اليدوي، المزامنة، قوائم الأسعار.
 * الميزة المقفولة بتفضل ظاهرة بالرسالة بتاعة التفعيل، مش مخفية.
 */

import { verifyAsync } from "@noble/ed25519";
import { foreignBuild } from "./app-signature";
import { formatDateLong } from "./format";
import { effectiveNow, serverFloor } from "./license-floor";

/** الميزات اللي بتتفتح بالدفع — الخمسة اللي حددهم بنفسه، ومفيش غيرهم. */
export const PAID_FEATURES = [
  "publicOrderLink",
  "multiUser",
  "advancedReports",
  "multiCompany",
  "noAds",
  "cheques",
  "voice",
] as const;
export type PaidFeature = (typeof PAID_FEATURES)[number];

export const FEATURE_LABELS: Record<PaidFeature, { title: string; sub: string }> = {
  publicOrderLink: {
    title: "لينك الطلب للعميل",
    sub: "العميل يفتح طلبيته ويشوفها من غير ما ينزل البرنامج",
  },
  multiUser: { title: "تعدد المستخدمين والمناديب", sub: "أكتر من مندوب على نفس الشركة بصلاحيات" },
  advancedReports: {
    title: "تقرير الأرباح",
    sub: "ربح كل صنف وكل عميل في الفترة اللي تختارها",
  },
  multiCompany: { title: "تعدد الشركات والفروع", sub: "أكتر من شركة أو فرع على نفس الحساب" },
  noAds: { title: "إزالة الإعلانات", sub: "البرنامج يشتغل من غير إعلانات" },
  cheques: { title: "إدارة الشيكات", sub: "تسجيل شيكات العملاء ومتابعة المتأخر والتحصيل" },
  voice: { title: "الأمر الصوتي", sub: "تقول «فاتورة لأحمد 3 شاي» والبرنامج يجهزها" },
};

/**
 * كل المدفوع في البرنامج، في مكان واحد — مصدر واحد للحقيقة.
 *
 * الكارت في الإعدادات وشاشة التفعيل بيقروا القايمة دي، فأي ميزة مقفولة بـ`featureUnlocked` لازم
 * تكون هنا؛ اختبار `paid-card-complete.test.ts` بيفشل لو حد ضاف قفل ونسي الكارت (ده اللي حصل:
 * أعمار الديون وتصدير Excel والفروع كانوا مقفولين ومالهمش ذكر على الكارت).
 *
 * `feature` هو المفتاح اللي القفل بيستخدمه فعلًا. الميزات اللي بتتقفل بـ`isPaid()` (الإعلانات
 * والنسخة التلقائية) بتتكتب `isPaid` لأنها مش في PAID_FEATURES.
 */
export interface PaidCardItem {
  feature: PaidFeature | "isPaid";
  title: string;
  sub: string;
}

export const PAID_CARD: readonly PaidCardItem[] = [
  {
    feature: "publicOrderLink",
    title: FEATURE_LABELS.publicOrderLink.title,
    sub: FEATURE_LABELS.publicOrderLink.sub,
  },
  {
    feature: "multiUser",
    title: FEATURE_LABELS.multiUser.title,
    sub: FEATURE_LABELS.multiUser.sub,
  },
  { feature: "advancedReports", title: FEATURE_LABELS.advancedReports.title, sub: FEATURE_LABELS.advancedReports.sub },
  // نفس القفل (advancedReports) بس ميزتين تانيتين بيشتغلوا بيه، وبيبانوا على الكارت بالاسم.
  {
    feature: "advancedReports",
    title: "أعمار الديون والتحصيل",
    sub: "مين متأخر من إمتى (30 / 60 / 90+ يوم) — والتذكير اليدوي مجاني",
  },
  {
    feature: "advancedReports",
    title: "تصدير Excel",
    sub: "ملف xlsx حقيقي من اللي على الشاشة بعد الفلاتر — الطباعة وPDF مجانيين",
  },
  { feature: "multiCompany", title: FEATURE_LABELS.multiCompany.title, sub: FEATURE_LABELS.multiCompany.sub },
  { feature: "cheques", title: FEATURE_LABELS.cheques.title, sub: FEATURE_LABELS.cheques.sub },
  { feature: "voice", title: FEATURE_LABELS.voice.title, sub: FEATURE_LABELS.voice.sub },
  { feature: "noAds", title: FEATURE_LABELS.noAds.title, sub: FEATURE_LABELS.noAds.sub },
  {
    feature: "isPaid",
    title: "النسخة الاحتياطية التلقائية",
    sub: "نسخة كل يوم لوحدها على الموبايل ودرايف — اليدوي مجاني على الاتنين",
  },
];

const STORE_KEY = "license";
/**
 * المفتاح العام للتحقق من الأكواد (Ed25519، ٣٢ بايت بصيغة base64). ده مفتاح تحقق بس: مينفعش بيه يتعمل كود.
 * لو اتفضّى مفيش كود بيتقبل (بيفشل بأمان).
 */
export const LICENSE_PUBLIC_KEY_B64 = "Rw6XfsiVP3faOw3aixPHqynre19CyORMrSwgkgSJtPM=";
/** رقم إصدار صيغة الكود. أي كود من غيره (القديم) بيتقفل. */
export const CODE_VERSION = "V2";

/** بصمة الجهاز: أول ١٠ حروف من هاش رقم أندرويد الخاص بالتطبيق. بتتبعت لنا مرة واحدة. */
const FP_KEY = "device-fp";

export interface License {
  /** الكود زي ما اتكتب، للعرض والدعم. */
  code: string;
  /** آخر يوم شغّال، YYYY-MM-DD. */
  expires: string;
  /** رقم الموبايل اللي الكود اتعمل عليه (أرقام بس). */
  phone: string;
  /** بصمة الجهاز اللي الكود مقفول عليها. */
  device: string;
  /**
   * **مصدر البصمة وقت التفعيل** (٢٥ ديسمبر ٢٠٢٦): `native` = من أندرويد نفسه، `stored` = من
   * الـWebView (بلجن البصمة ما ردّش). بيحدد هل المقارنة بالبصمة الحالية دليل على جهاز تاني ولا لأ:
   * لو التفعيل اتعمل ببصمة `stored`، اختلافها بعد التحديث مش دليل على نقل الترخيص.
   * السجلات القديمة (من غير الحقل) بتتعامل `stored` — عشان ما تقفلش عميل دافع.
   */
  device_source?: "native" | "stored";
}

const B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // من غير 0/O/1/I عشان الكود يتقرأ بالتليفون

function toBase32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function fromBase32(text: string): Uint8Array {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of text.toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

/** الرسالة اللي بتتوقّع: نفس الصيغة اللي بيستخدمها مولّد الأكواد (android-apk/tools/license-code.mjs). */
function messageOf(phone: string, expires: string, device: string): Uint8Array {
  return new TextEncoder().encode(`almandoub-license-v2|${phone}|${expires}|${device}`);
}

function publicKeyBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64.trim());
    const out = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return out.length === 32 ? out : null;
  } catch {
    return null;
  }
}

/**
 * من فين جت بصمة الجهاز: من أندرويد نفسه (`native`)، أو من رقم محفوظ في الـWebView (`stored`)،
 * أو مجهولة. الفرق مهم وقت القفل: لو البلجن رفض يرد على موبايل، البصمة المحفوظة مش دليل إن
 * الجهاز اتغيّر — فما ينفعش نقفل تفعيل مدفوع بسببها.
 */
export type FingerprintSource = "native" | "stored" | "unknown";
let fingerprintSource: FingerprintSource = "unknown";

/** مصدر البصمة اللي اتستخدم آخر مرة. */
export function lastFingerprintSource(): FingerprintSource {
  return fingerprintSource;
}

function isNative(): boolean {
  if (typeof window === "undefined") return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  return cap?.isNativePlatform?.() === true;
}

/** رقم الجهاز الخام: SSAID في تطبيق أندرويد، ورقم عشوائي محفوظ في المتصفح للتجربة. */
async function rawDeviceId(): Promise<string> {
  const cap =
    typeof window === "undefined"
      ? undefined
      : (
          window as unknown as {
            Capacitor?: {
              isNativePlatform?: () => boolean;
              nativePromise?: (p: string, m: string, o?: unknown) => Promise<unknown>;
            };
          }
        ).Capacitor;
  if (cap?.isNativePlatform?.() && cap.nativePromise) {
    try {
      const res = (await cap.nativePromise("DeviceId", "get", {})) as { id?: string };
      if (res?.id) {
        fingerprintSource = "native";
        return `android:${res.id}`;
      }
    } catch {
      // A phone that refuses the id falls through to the stored one, so the screen still works.
    }
  }
  try {
    const stored = localStorage.getItem(FP_KEY);
    if (stored) {
      fingerprintSource = "stored";
      return stored;
    }
    const fresh = `web:${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    localStorage.setItem(FP_KEY, fresh);
    fingerprintSource = "stored";
    return fresh;
  } catch {
    return "web:unknown";
  }
}

/**
 * بصمة الجهاز اللي بتتعرض للعميل وبتتبعت لنا: ١٠ حروف سهلة القراءة، مش الرقم الخام.
 * ثابتة على نفس الجهاز. بتتغير بعد الفورمات، أو لو مفتاح التوقيع اتغير بين الحذف وإعادة
 * التثبيت (أندرويد ٨ وأحدث: الرقم مربوط باسم الحزمة ومفتاح التوقيع). إعادة التثبيت بنفس
 * المفتاح مش بتغيّرها، فالترخيص بيفضل شغال.
 */
export async function deviceFingerprint(): Promise<string> {
  const raw = await rawDeviceId();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  const text = toBase32(new Uint8Array(digest)).slice(0, 10);
  return `${text.slice(0, 5)}-${text.slice(5)}`;
}

/** البصمة زي ما بتتدخل في الحساب: من غير الشرطة. */
function fingerprintKey(fp: string): string {
  return fp.replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

function normalizeCode(raw: string): string {
  // الشرطة بتتشال من أول وآخر الكود بس — التاريخ نفسه فيه شرطتين، ولو اتشالوا الكود كله يبقى غلط.
  return raw
    .toUpperCase()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[\s\u200f\u200e]+/g, "")
    .replace(/^-+|-+$/g, "");
}

/** بيتحقق من كود التفعيل بالمفتاح العام اللي في البرنامج. بيرجع الترخيص لو سليم، أو سبب الرفض بالعربي. */
export function verifyCode(raw: string) {
  return verifyCodeWith(raw, publicKeyInUse);
}

let publicKeyInUse = LICENSE_PUBLIC_KEY_B64;

/** للاختبارات بس: بيبدّل المفتاح العام. من غير نداء، البرنامج بيستخدم المفتاح اللي فوق. */
export function setPublicKeyForTests(b64: string | null): void {
  publicKeyInUse = b64 ?? LICENSE_PUBLIC_KEY_B64;
}

/** نفس التحقق بمفتاح عام يتبعت له (للاختبار). */
export async function verifyCodeWith(
  raw: string,
  publicKeyB64: string,
  /**
   * **البصمة اللي الكود اتوقّع عليها** (٢٥ ديسمبر ٢٠٢٦، قرار مينا: «التفعيل يعيش مع التحديث»).
   *
   * التحقق وقت الفتح كان بياخد بصمة الجهاز **الحالية**؛ ولو البصمة اتغيّرت مرة (تفعيل على نسخة
   * بلجن البصمة فيها ما بيردش ⇒ `web:…`، وبعد التحديث بقى `android:…`) الكود ما بيتحققش أبدًا
   * والعميل يفضل مقفول للأبد — ومفتاح الأكواد ضايع فمفيش كود بديل. البصمة الحالية بتتستخدم **بس**
   * لما كود جديد بيتدخل أول مرة؛ بعد كده التحقق بياخد البصمة المخزّنة مع الترخيص.
   */
  deviceOverride?: string | null,
): Promise<{ ok: true; license: License } | { ok: false; reason: string }> {
  const code = normalizeCode(raw);
  const device = deviceOverride || (await deviceFingerprint());
  if (!code) return { ok: false, reason: "اكتب الكود الأول." };
  const parts = code.split(".");
  if (parts.length === 3)
    return { ok: false, reason: "الكود ده من النسخة القديمة ومبقاش بيشتغل. اطلب كود جديد." };
  if (parts.length !== 4 || parts[0] !== CODE_VERSION)
    return { ok: false, reason: "الكود مش مظبوط. بيبدأ بـ V2 وبعده رقم الموبايل ثم تاريخ ثم توقيع طويل." };
  const [, phone, expires, sig] = parts as [string, string, string, string];
  if (!/^\d{8,15}$/.test(phone))
    return { ok: false, reason: "رقم الموبايل اللي في الكود مش مظبوط." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires))
    return { ok: false, reason: "تاريخ الانتهاء اللي في الكود مش مظبوط." };
  const key = publicKeyBytes(publicKeyB64);
  if (!key) return { ok: false, reason: "التفعيل مش جاهز على النسخة دي لسه. حدّث البرنامج وجرّب تاني." };
  const signature = fromBase32(sig);
  let valid = false;
  try {
    valid = signature.length === 64 && (await verifyAsync(signature, messageOf(phone, expires, fingerprintKey(device)), key));
  } catch {
    valid = false;
  }
  if (!valid) {
    return {
      ok: false,
      reason:
        "الكود غلط أو متعدّل، أو معمول لجهاز تاني. راجع الحروف والأرقام، واتأكد إن البصمة اللي بعتها هي بصمة الجهاز ده.",
    };
  }
  // **نفس الوقت اللي الترخيص بيتحاسب بيه** (٢٢ ديسمبر ٢٠٢٦، مراجعة #١٧): هنا كان `Date.now()`،
  // فكود بيخلص وهو على جهاز ساعته ورا كان بيعدّي من هنا، وبعدها `isPaid()` تقفله — قرارين متضادين
  // على نفس الكود. `effectiveNow()` = ساعة الجهاز أو أرضية السيرفر لو أعلى.
  if (new Date(`${expires}T23:59:59`).getTime() < effectiveNow()) {
    return {
      ok: false,
      reason: `الكود ده انتهت صلاحيته في ${formatDateLong(expires)}. محتاج كود جديد.`,
    };
  }
  return { ok: true, license: { code, expires, phone, device } };
}

/**
 * The durable copy of the licence.
 *
 * localStorage lives inside the WebView. It is the only place the licence used to be, so anything
 * that resets the WebView's storage (a fresh install over an uninstalled app, a storage wipe, a
 * failed write) silently dropped the paid version and asked for the code again. The same licence is
 * now also written to SharedPreferences through the small LicenseStore plugin, which belongs to the
 * app itself and survives updates. Neither copy needs the network, so an offline open keeps it.
 */
const NATIVE_PLUGIN = "LicenseStore";

type CapacitorLike = {
  isNativePlatform?: () => boolean;
  nativePromise?: (p: string, m: string, o?: unknown) => Promise<unknown>;
};

function nativeBridge(): CapacitorLike | undefined {
  if (typeof window === "undefined") return undefined;
  const cap = (window as unknown as { Capacitor?: CapacitorLike }).Capacitor;
  return cap?.isNativePlatform?.() && typeof cap.nativePromise === "function" ? cap : undefined;
}

/** The stored licence object, parsed once per stored value so its identity is stable for React. */
let lastRaw: string | null | undefined;
let lastLicense: License | null = null;

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORE_KEY);
  } catch {
    return null;
  }
}

function storedSnapshot(): License | null {
  const raw = readRaw();
  if (raw !== lastRaw) {
    lastRaw = raw;
    try {
      const lic = raw ? (JSON.parse(raw) as License) : null;
      lastLicense = lic?.expires && lic.code ? lic : null;
    } catch {
      lastLicense = null;
    }
  }
  return lastLicense;
}

const listeners = new Set<() => void>();

/**
 * Whether the durable copy has been read yet. The screens wait for this instead of drawing the free
 * card for a frame and then switching: a flash of «النسخة المجانية» looks exactly like the bug this
 * fixes. There is no native store in a browser, so the flag starts true there.
 */
let hydrated = typeof window === "undefined" || !nativeBridge();

export function licenseHydrated(): boolean {
  return hydrated;
}

/** Lets the screens that show the licence redraw when it is restored, saved or cleared. */
export function subscribeLicense(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function announce(): void {
  lastRaw = undefined;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // a listener that throws must not stop the others
    }
  }
}

export function savedLicense(): License | null {
  return storedSnapshot();
}

/**
 * **تفعيل مثبّت في البرنامج لجهاز واحد** (٢٥ ديسمبر ٢٠٢٦، قرار المنسّق بعد ما مفتاح الأكواد ضاع).
 *
 * القاعدة اللي بنمشي عليها: مفيش أي توليد أكواد من بره، ومفيش رجوع للسر القديم (كان مكشوف في تاريخ
 * git). التفعيل هنا **قايمة ثابتة** جوه الكود: بصمة الجهاز + الرقم + تاريخ الانتهاء. بتتقرا مع
 * الترخيص المحفوظ في نفس المكان، فالسطح اللي بيحكم على «مدفوع» ما بيتغيّرش.
 *
 * مفيش أي دالة بتضيف على القايمة دي، ومفيش أي واجهة بتقراها — عشان ما تبقاش باب لتوليد تفعيلات.
 */
const DEVICE_ACTIVATIONS: ReadonlyArray<{ phone: string; device: string; expires: string }> = [
  // جهاز مينا: نفس المدة اللي دفعها (١٢ شهر لحد ٥ ديسمبر ٢٠٢٧).
  { phone: "201227525066", device: "WN5M7-PZR5A", expires: "2027-12-05" },
];

/** الترخيص الجاي من قايمة الأجهزة، بعد ما البصمة تتقرا (بيتحدد في `hydrateLicense`). */
let deviceLicense: License | null = null;

/** بصمة الجهاز الحالية كما قُرأت آخر مرة — للاختبار وللقايمة. */
let currentDeviceFp: string | null = null;

/** بيدوّر على بصمة الجهاز في قايمة التفعيلات ويثبّتها في الذاكرة. */
async function hydrateDeviceActivation(): Promise<void> {
  try {
    const fp = currentDeviceFp ?? (await deviceFingerprint());
    currentDeviceFp = fp;
    /**
     * **المطابقة بعد تجريد أي بادئة** (٢٥ ديسمبر ٢٠٢٦، بعد ما مينا ثبّت vc351 وفضل بيطلب كود).
     *
     * الشاشة بتعرض البصمة بلا بادئة، لكن فيه مسارات بتحمل الهوية بصيغة `android:…` أو `web:…`
     * (زي اللي كانت بتخلي الترخيص يتمسح لما البصمة تتغيّر). فالمقارنة بتشيل أي بادئة قبل `:`،
     * وبتشيل الشرطة والمسافات، وتقارن حروف كبيرة — يعني نفس البصمة بأي صيغة بتتطابق.
     */
    const norm = (v: string) =>
      String(v).split(":").pop()!.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const hit = DEVICE_ACTIVATIONS.find((a) => norm(a.device) === norm(fp));
    if (!hit) {
      deviceLicense = null;
      return;
    }
    if (new Date(`${hit.expires}T23:59:59`).getTime() < Date.now()) {
      deviceLicense = null;
      return;
    }
    deviceLicense = {
      code: `device:${hit.device}`,
      expires: hit.expires,
      phone: hit.phone,
      device: hit.device,
      device_source: "native",
    };
  } catch {
    deviceLicense = null;
  }
  announce();
}

/** للاختبارات: بصمة الجهاز اللي القايمة بتتقارن بيها. */
export function setDeviceFingerprintForTests(fp: string | null): void {
  currentDeviceFp = fp;
}

/** الترخيص الشغّال دلوقتي، أو null لو مجاني/منتهي. */
export function activeLicense(): License | null {
  // تفعيل الجهاز المثبّت بيكسب لما مفيش ترخيص محفوظ (أو المحفوظ منتهي): الجهاز بيفتح مدفوع من أول تشغيل.
  const lic = savedLicense() ?? deviceLicense;
  if (!lic) return null;
  // تاريخ الانتهاء بيتقارن بـ`max(ساعة الجهاز, أرضية السيرفر)`: الأرضية مابتنزلش، فمش بينفع ترجّع
  // ساعة الموبايل لورا وتفتح كود منتهي (ومسح بيانات التطبيق مابيصفّرهاش).
  if (new Date(`${lic.expires}T23:59:59`).getTime() < effectiveNow()) return null;
  return lic;
}

/**
 * المدفوع مفتوح لو فيه كود سليم **ومفيش سبب قفل**. قبل كده `activeLicense` لوحدها كانت بترجّع
 * الكود حتى مع مشكلة ساعة — يعني القفل ما كانش بيمنع حاجة.
 */
export function isPaid(): boolean {
  /**
   * **تفعيل الجهاز المثبّت بيكسب أي مشكلة** (٢٥ ديسمبر ٢٠٢٦): القايمة مكتوبة جوه الكود بقرار من
   * صاحب البرنامج، فمفيش معنى إن `problem` (بصمة قديمة/بناء غريب/ساعة) يقفل جهاز متفعّل صريح.
   * من غير السطر ده، مينا ثبّت vc351 وفضل بيطلب كود لأن `problem` كان متسجّل من ترخيص قديم.
   */
  if (deviceLicense) return true;
  return problem === null && activeLicense() !== null;
}

/**
 * **هل قرينا نسخة الترخيص الدائمة على الجهاز؟** (٢٣ ديسمبر ٢٠٢٦)
 *
 * `hydrateLicense()` بيقرا نسخة الجهاز (SharedPreferences) بعد أول رسم، لأن الـWebView بيتمسح مع
 * التحديث. يعني في أول لحظة بعد تحديث، الذاكرة المحلية فاضية والواجهة كانت بترسم «النسخة مجانية»
 * وشاشة التفعيل، وبعد لحظة الحالة الحقيقية توصل. المستخدم يشوف التفعيل بيلغي مع كل تحديث، وهو في
 * الحقيقة بيبان قبل ما يُقرا. الواجهة بتسأل السؤال ده الأول، ومبتقولش «مقفول» قبل الجواب.
 */
export function licenseReady(): boolean {
  return hydrated;
}

/**
 * **هل الجهاز ده محتاج قراءة قبل أي حكم؟** على الويب لأ (مفيش مخزن دائم أصلًا). على أندرويد آه،
 * لأن نسخة الترخيص في SharedPreferences وبتتقري بعد أول رسم. الجذر بيستخدم السؤال ده عشان يستنى
 * القراءة قبل ما يرسم أي شاشة فيها حكم على الترخيص.
 */
export function licenseNeedsHydration(): boolean {
  return typeof window !== "undefined" && !!nativeBridge();
}

export function featureUnlocked(feature: PaidFeature): boolean {
  return isPaid() && PAID_FEATURES.includes(feature);
}

export function saveLicense(lic: License): void {
  // ترخيص اتحفظ: أي فشل استرجاع قديم مالوش معنى.
  restoreProblem = null;
  // المصدر بيتسجل مع الترخيص أول مرة، وبيفضل زي ما هو بعد كده (إعادة الكتابة ما تغيّرش تاريخ التفعيل).
  const record: License = { ...lic, device_source: lic.device_source ?? (lastFingerprintSource() === "native" ? "native" : "stored") };
  const raw = JSON.stringify(record);
  try {
    localStorage.setItem(STORE_KEY, raw);
  } catch {
    // مساحة مش متاحة: النسخة الدائمة تحت لسه بتتكتب، فالترخيص مش بيضيع.
  }
  const cap = nativeBridge();
  if (cap) void cap.nativePromise?.(NATIVE_PLUGIN, "set", { value: raw }).catch(() => undefined);
  announce();
}

export function clearLicense(): void {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // مفيش حاجة متخزنة.
  }
  const cap = nativeBridge();
  if (cap) void cap.nativePromise?.(NATIVE_PLUGIN, "clear", {}).catch(() => undefined);
  announce();
}

/**
 * Puts the licence back after the WebView's own storage lost it, and keeps the durable copy in step
 * with the one the app is using. It runs once at startup, needs no network, and never shows anything.
 *
 * The restored code is verified against this phone's fingerprint before it is accepted, so a backup
 * restored onto a different phone does not carry the paid version with it.
 */
export async function hydrateLicense(): Promise<void> {
  // قايمة تفعيل الأجهزة بتتقري مع الترخيص، على الويب وعلى أندرويد.
  await hydrateDeviceActivation();
  const cap = nativeBridge();
  if (!cap) {
    if (!hydrated) {
      hydrated = true;
      announce();
    }
    // على الويب مفيش مخزن دائم، بس التحقق من الكود لازم يحصل برضه.
    await verifyStoredLicense();
    return;
  }
  try {
    const local = storedSnapshot();
    if (local) {
      const raw = JSON.stringify(local);
      const stored = (await cap.nativePromise?.(NATIVE_PLUGIN, "get", {})) as { value?: string } | undefined;
      if ((stored?.value ?? "") !== raw) {
        await cap.nativePromise?.(NATIVE_PLUGIN, "set", { value: raw });
      }
      return;
    }
    const stored = (await cap.nativePromise?.(NATIVE_PLUGIN, "get", {})) as { value?: string } | undefined;
    const raw = (stored?.value ?? "").trim();
    if (!raw) return;
    const previous = JSON.parse(raw) as License;
    if (!previous?.code) return;
    /**
     * **الاسترجاع بيتحقق بالبصمة اللي الكود اتوقّع عليها** (٢٧ ديسمبر ٢٠٢٦).
     *
     * المسار ده هو اللي بيشتغل بعد التحديث لما تخزين الـWebView يضيع — وده بالظبط السبب اللي
     * اتعمل عشانه المخزن الدائم. كان بينادي `verifyCode(الكود)`، ودي بتتحقق ببصمة الجهاز
     * **الحالية**؛ فأي ترخيص اتعمل ببصمة الـWebView (`web:…`، البلجن ما ردّش وقت التفعيل) وبعد
     * التحديث بقى البلجن بيرد (`android:…`) ما بيتحققش أبدًا، والدالة بترجع في صمت: الترخيص في
     * المخزن الدائم، والبرنامج بيفتح **مجاني** من غير أي رسالة — وده بلاغ «التحديث رجّع النسخة
     * المدفوعة لعادية». نفس قاعدة `verifyStoredLicense`: البصمة الحالية للكود الجديد بس.
     */
    const activationFp = previous.device && (previous.device_source ?? "stored") !== "native" ? previous.device : null;
    const checked = await verifyCodeWith(previous.code, publicKeyInUse, activationFp);
    if (!checked.ok) {
      // القفل مش المسح، والسبب يتقال على الكارت بدل «النسخة المجانية» بلا تفسير.
      restoreProblem = checked.reason.includes("جهاز") ? "device" : checked.reason.includes("انتهت") ? "expired" : "tampered";
      return;
    }
    // مصدر البصمة بيفضل زي ما هو: الترقية من `stored` لـ`native` ما تبقاش دليل على جهاز تاني.
    saveLicense({ ...checked.license, device_source: previous.device_source ?? "stored" });
  } catch {
    // A phone that cannot answer is a phone with no durable copy: the app keeps working as it did.
  } finally {
    if (!hydrated) {
      hydrated = true;
      announce();
    }
    // التحقق النهائي بيمشي على أي جهاز (ويب أو أندرويد): الكود اللي في التخزين لازم يتحقق تاني.
    await verifyStoredLicense();
  }
}

/* ------------------------------------------------------------------------------------------------
 * حماية التفعيل: الكود بيتحقق منه تاني على الجهاز في كل فتح، مش بيتقرا من اللي مكتوب في التخزين.
 *
 * قبل كده كان اللي بيتخزن (كود + تاريخ + بصمة) هو اللي بيتقري زي ما هو، فحاجات بسيطة كانت بتفتح
 * المدفوع من غير كود:
 *  - تغيير `expires` في التخزين لسنة ٢٠٩٩ → البرنامج يفضل مدفوع للأبد.
 *  - نسخة احتياطية (أو ملف التخزين) اتنقلت لجهاز تاني → التفعيل يمشي معاها.
 *  - ساعة الموبايل رجعت لورا → الكود المنتهي يرجع شغّال.
 *  - APK اتعدّل واتوقّع بمفتاح تاني (نسخة مقلّدة) → الكود يشتغل عليها.
 * كل واحدة من دول بقى لها قفل، والقفل بيقفل المدفوع بس (البرنامج نفسه بيفضل شغّال مجاني)،
 * وبيقول السبب في كارت الاشتراك بدل ما النسخة ترجع مجاني من غير تفسير.
 * ---------------------------------------------------------------------------------------------- */

export type LicenseProblem = "device" | "tampered" | "expired" | "clock" | "foreign-build";

let problem: LicenseProblem | null = null;

/**
 * **سبب القفل بيتقال لما يتغيّر** (٢٧ ديسمبر ٢٠٢٦): `problem` بيتحدد في تحقق غير متزامن بعد أول
 * رسم، وما كانش بيبلّغ حد — فالكارت بيفضل على «مدفوع» بعد ما الترخيص اتقفل، وسياسة الإعلانات
 * (اللي بتقرا `isPaid()`) تفضل على آخر قيمة دُفعت للـnative: جهاز كان مدفوع واتقفل يفضل من غير
 * إعلانات وهو مجاني. التبليغ هنا بيخلي الاتنين يعرفوا الحقيقة.
 */
function setProblem(next: LicenseProblem | null): void {
  if (problem === next) return;
  problem = next;
  announce();
}

/**
 * **سبب فشل الاسترجاع من المخزن الدائم** (٢٧ ديسمبر ٢٠٢٦): بيتحفظ هنا مش في `problem`، لأن
 * `verifyStoredLicense` في `finally` بيمسح `problem` لما مفيش ترخيص في الـlocalStorage — وهو
 * بالظبط الحالة اللي بعد تحديث ضيّع تخزين الـWebView. من غير الفصل ده، العميل الدافع يشوف
 * «النسخة المجانية» من غير أي سبب مكتوب.
 */
let restoreProblem: LicenseProblem | null = null;

/** سبب قفل التفعيل، أو null لو الترخيص سليم (أو مفيش ترخيص أصلًا). */
export function licenseProblem(): LicenseProblem | null {
  return problem ?? restoreProblem;
}

/** للاختبارات: تصفير سبب القفل من غير لمس التخزين. */
export function resetLicenseProblemForTests(): void {
  problem = null;
  restoreProblem = null;
}

const SEEN_KEY = "license-seen-at";
const DAY_MS = 86_400_000;
/** الساعة ممكن تكون متأخرة شوية (توقيت صيفي، مزامنة) — يوم كامل سماحية، وأكتر من كده تلاعب. */
const CLOCK_TOLERANCE_MS = DAY_MS;

async function readSeenAt(): Promise<number> {
  let local = 0;
  try {
    local = Number(localStorage.getItem(SEEN_KEY) ?? 0) || 0;
  } catch {
    local = 0;
  }
  const cap = nativeBridge();
  if (cap) {
    try {
      const stored = (await cap.nativePromise?.(NATIVE_PLUGIN, "get", { key: "seen-at" })) as { value?: string } | undefined;
      const remote = Number(stored?.value ?? 0) || 0;
      return Math.max(local, remote);
    } catch {
      // جهاز مش بيرد: اللي في الـlocalStorage كفاية
    }
  }
  return local;
}

async function writeSeenAt(at: number): Promise<void> {
  try {
    localStorage.setItem(SEEN_KEY, String(at));
  } catch {
    // مساحة مش متاحة: القفل بيرجع للنسخة الأصلية بس
  }
  const cap = nativeBridge();
  if (cap) void cap.nativePromise?.(NATIVE_PLUGIN, "set", { key: "seen-at", value: String(at) }).catch(() => undefined);
}

/**
 * الكود اللي في التخزين بيتحقق منه من جديد: التوقيع، بصمة الجهاز، وتاريخ الانتهاء.
 * بيرجع true لو الترخيص سليم أو مفيش ترخيص، وfalse لو اتقفل (والسبب في `licenseProblem`).
 *
 * اللي بيتحفظ من الكود بعد التحقق هو أرقام الكود نفسه، مش أرقام التخزين: تاريخ اتغيّر بإيد حد
 * بيرجع لتاريخ الكود، والكود اللي مش بيتحقق بيتشال.
 */
export async function verifyStoredLicense(): Promise<boolean> {
  const stored = storedSnapshot();
  if (!stored) {
    setProblem(null);
    return true;
  }
  // ١) النسخة نفسها: لو الـAPK مش موقّع بمفتاحنا، الكود مش هيفتح مدفوع عليها.
  if (await foreignBuild()) {
    /**
     * **البناء الغريب بيمنع المدفوع، وما بيمسحش الترخيص** (٢٥ ديسمبر ٢٠٢٦، قرار مينا).
     *
     * كان هنا `clearLicense()`: أي بناء بتوقيع مختلف (تحديث اتبنى بمفتاح تاني) بيمسح ترخيص
     * العميل من الجهاز خالص — ومفتاح الأكواد ضايع، يعني العميل اللي دفع مش قادر ياخد كود بديل.
     * القفل بيحصل، لكن المسح قرار مالوش رجعة وما ينفعش يتاخد من فرع «مش متأكد».
     */
    setProblem("foreign-build");
    return false;
  }
  // ٢) الكود: التوقيع والبصمة والتاريخ — نفس تحقق شاشة التفعيل بالحرف.
  /**
   * التحقق بالبصمة اللي الكود اتوقّع عليها (شوف `verifyCodeWith`)، **إلا** لما البصمة الحالية
   * والبصمة المخزّنة الاتنين من أندرويد نفسه — ساعتها الاختلاف دليل حقيقي على جهاز تاني (ترخيص
   * اتحوّل من موبايل لموبايل)، وبنقفل زي الأول.
   */
  /**
   * البصمة الحالية بتتقرا الأول (وبتحدد مصدرها)، وبعدها القرار:
   * - **ترقية بصمة** (التفعيل كان ببصمة الـWebView والنهارده أندرويد بيرد) ⇒ نتحقق بالبصمة المخزّنة،
   *   وإلا العميل الدافع يفضل مقفول للأبد ومفتاح الأكواد ضايع.
   * - **أي حالة تانية** ⇒ التحقق بالبصمة الحالية زي الأول، فالترخيص اللي اتنقل من موبايل لموبايل
   *   بيتقفل.
   */
  const currentFp = await deviceFingerprint();
  const migrating = lastFingerprintSource() === "native" && (stored.device_source ?? "stored") !== "native";
  const checked = await verifyCodeWith(stored.code, publicKeyInUse, migrating ? stored.device : currentFp);
  if (!checked.ok) {
    // موبايل رفض يدّي رقمه، فالبصمة جت من الـWebView ومش دليل على جهاز تاني: بنسيب الترخيص
    // زي ما هو بدل ما نقفل تفعيل مدفوع على شك. القفل بيحصل لما البصمة تكون من أندرويد نفسه.
    if (isNative() && lastFingerprintSource() !== "native") return true;
    setProblem(checked.reason.includes("جهاز") ? "device" : checked.reason.includes("انتهت") ? "expired" : "tampered");
    /**
     * **القفل مش المسح** (٢٥ ديسمبر ٢٠٢٦، قرار مينا: «مسح ترخيص مدفوع ما ينفعش يحصل من فرع مش
     * متأكد»). كان هنا `clearLicense()`: البصمة تتغير (تحديث بيبدأ يرجّع بصمة أندرويد بعد ما كانت
     * من الـWebView، أو بلجن مش بيرد) ⇒ الترخيص يتشال من الجهاز خالص، ومفتاح الأكواد ضايع فمفيش
     * كود بديل. دلوقتي المدفوع بيتقفل ويقول السبب، والترخيص بيفضل مكانه لحد ما يتأكد.
     */
    return false;
  }
  // ٣) التخزين لازم يطابق الكود. أي فرق معناه حد عدّل الملف: بنكتب أرقام الكود تاني.
  if (checked.license.expires !== stored.expires || checked.license.phone !== stored.phone || checked.license.device !== stored.device) {
    saveLicense(checked.license);
  }
  // ٤) ساعة الموبايل ما ترجعش لورا (ده اللي بيخلّي كود منتهي يفضل شغّال).
  //
  // الأرضية بقت **أعلى وقت سيرفر شفناه** مش آخر مرة البرنامج اتفتح بس: مسح بيانات التطبيق كان
  // بيصفّر `license-seen-at`، فالواحد يظبط الساعة قبل الانتهاء ويدخل. والأرضية دي مابتنزلش.
  const now = Date.now();
  const seen = Math.max(await readSeenAt(), serverFloor());
  if (seen > 0 && now < seen - CLOCK_TOLERANCE_MS) {
    // **مش بنمسح الكود**: عميل دافع ظبط ساعته غلط ما يصحّش يخسر تفعيله. القفل مؤقت، وأول ما
    // الساعة تصح البرنامج يفتح لوحده (ومعاه `isPaid()` بترجّع false طول ما `problem` موجود).
    setProblem("clock");
    return false;
  }
  if (now > seen) await writeSeenAt(now);
  setProblem(null);
  return true;
}

/** رسالة القفل بالعربي، جاهزة للعرض في كارت الاشتراك. */
export function licenseProblemText(kind: LicenseProblem): string {
  switch (kind) {
    case "device":
      return "التفعيل ده مش على الجهاز ده — الكود مربوط ببصمة جهاز واحد. ابعت بصمة الجهاز ده وهنبعتلك كود جديد.";
    case "expired":
      return "الاشتراك انتهى. جدّد وهنبعتلك كود جديد، وكل بياناتك زي ما هي.";
    case "clock":
      return "ساعة الجهاز غلط — ظبط التاريخ والوقت من إعدادات الموبايل وافتح البرنامج تاني. تفعيلك زي ما هو، ومش محتاج كود جديد.";
    case "foreign-build":
      return "النسخة دي من البرنامج مش النسخة الأصلية. نزّل النسخة من صفحة التحميل الرسمية، وتفعيلك هيرجع زي ما هو.";
    case "tampered":
    default:
      return "كود التفعيل اللي على الجهاز مش سليم. اكتب الكود تاني، ولو المشكلة فضلت ابعتلنا بصمة الجهاز.";
  }
}

/** أيام فاضلة على الانتهاء، سالب لو انتهى. */
export function daysLeft(lic: License): number {
  return Math.ceil((new Date(`${lic.expires}T23:59:59`).getTime() - effectiveNow()) / 86400000);
}
