/**
 * النسخة المدفوعة: كود تفعيل بيتولد عندنا، والبرنامج بيتأكد منه على الجهاز نفسه.
 *
 * مفيش سيرفر ومفيش Google Play Billing: المندوب بيدفع فودافون كاش أو إنستاباي، إحنا بنبعتله كود،
 * وهو بيدخله مرة واحدة، والبرنامج يفضل مفعّل أوفلاين لحد تاريخ الانتهاء. الكود مبني على رقم موبايله
 * وتاريخ الانتهاء وتوقيع بمفتاح مش موجود في البرنامج، فمش بيتخمّن.
 *
 * ده قفل تجاري بسيط، مش حماية ضد واحد فاضل يفكك الـ APK — حد كفاية إن الكود ميشتغلش على جهاز
 * تاني ولا بعد تاريخه، وإن نسخ الكود بين الناس ما ينفعش.
 *
 * القاعدة اللي بنمشي عليها: مفيش قفل على أي حاجة غير الخمسة المتفق عليهم في PAID_FEATURES.
 * الطباعة والنسخ الاحتياطي والشيكات والصوت وكل حاجة تانية مفتوحة في المجاني.
 */

import { formatDateLong } from "./format";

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
  voice: { title: "الأمر الصوتي", sub: "تقول «فاتورة لأحمد ٣ شاي» والبرنامج يجهزها" },
};

const STORE_KEY = "license";
/** المفتاح اللي بيوقّع الأكواد. تغييره بيبطل كل الأكواد القديمة، فبيتغيرش غير بقرار. */
const SECRET = "almandoub-2026-license-v1-mena-safwat";
/** طول التوقيع بالحروف: ١٢ حرف معناها مليار احتمال تقريبًا، كفاية لكود بيتكتب باليد. */
const SIG_LEN = 12;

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

async function hmac(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return toBase32(new Uint8Array(sig)).slice(0, SIG_LEN);
}

/** نفس الصيغة اللي بيستخدمها مولّد الأكواد عندنا: <موبايل>.<تاريخ>.<توقيع> */
function payloadOf(phone: string, expires: string, device: string): string {
  return `${phone}|${expires}|${device}`;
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
      if (res?.id) return `android:${res.id}`;
    } catch {
      // A phone that refuses the id falls through to the stored one, so the screen still works.
    }
  }
  try {
    const stored = localStorage.getItem(FP_KEY);
    if (stored) return stored;
    const fresh = `web:${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("")}`;
    localStorage.setItem(FP_KEY, fresh);
    return fresh;
  } catch {
    return "web:unknown";
  }
}

/**
 * بصمة الجهاز اللي بتتعرض للعميل وبتتبعت لنا: ١٠ حروف سهلة القراءة، مش الرقم الخام.
 * ثابتة على نفس الجهاز، وبتتغير بعد الفورمات أو إعادة التثبيت — وده المقصود.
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

/** بيتحقق من كود التفعيل. بيرجع الترخيص لو سليم، أو سبب الرفض بالعربي. */
export async function verifyCode(
  raw: string,
): Promise<{ ok: true; license: License } | { ok: false; reason: string }> {
  const code = normalizeCode(raw);
  const device = await deviceFingerprint();
  if (!code) return { ok: false, reason: "اكتب الكود الأول." };
  const parts = code.split(".");
  if (parts.length !== 3)
    return { ok: false, reason: "الكود مش مظبوط. بيبقى على الشكل ده: 2010… ثم تاريخ ثم شرطة." };
  const [phone, expires, sig] = parts as [string, string, string];
  if (!/^\d{8,15}$/.test(phone))
    return { ok: false, reason: "رقم الموبايل اللي في الكود مش مظبوط." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires))
    return { ok: false, reason: "تاريخ الانتهاء اللي في الكود مش مظبوط." };
  const expected = await hmac(payloadOf(phone, expires, fingerprintKey(device)));
  if (expected !== sig.toUpperCase()) {
    return {
      ok: false,
      reason:
        "الكود غلط أو متعدّل، أو معمول لجهاز تاني. راجع الحروف والأرقام، واتأكد إن البصمة اللي بعتها هي بصمة الجهاز ده.",
    };
  }
  if (new Date(`${expires}T23:59:59`).getTime() < Date.now()) {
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

/** الترخيص الشغّال دلوقتي، أو null لو مجاني/منتهي. */
export function activeLicense(): License | null {
  const lic = savedLicense();
  if (!lic) return null;
  if (new Date(`${lic.expires}T23:59:59`).getTime() < Date.now()) return null;
  return lic;
}

export function isPaid(): boolean {
  return activeLicense() !== null;
}

export function featureUnlocked(feature: PaidFeature): boolean {
  return isPaid() && PAID_FEATURES.includes(feature);
}

export function saveLicense(lic: License): void {
  const raw = JSON.stringify(lic);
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
  const cap = nativeBridge();
  if (!cap) {
    if (!hydrated) {
      hydrated = true;
      announce();
    }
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
    const checked = await verifyCode(previous.code);
    if (!checked.ok) return;
    saveLicense(checked.license);
  } catch {
    // A phone that cannot answer is a phone with no durable copy: the app keeps working as it did.
  } finally {
    if (!hydrated) {
      hydrated = true;
      announce();
    }
  }
}

/** أيام فاضلة على الانتهاء، سالب لو انتهى. */
export function daysLeft(lic: License): number {
  return Math.ceil((new Date(`${lic.expires}T23:59:59`).getTime() - Date.now()) / 86400000);
}

/** الكود اللي بيتولّد عندنا — نفس المعادلة، بيتنفذ من سطر أوامر بره البرنامج. */
export async function generateCode(
  phone: string,
  expires: string,
  device: string,
): Promise<string> {
  const clean = phone.replace(/\D/g, "");
  return `${clean}.${expires}.${await hmac(payloadOf(clean, expires, fingerprintKey(device)))}`;
}
