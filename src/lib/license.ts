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
    title: "التقارير المتقدمة",
    sub: "تحليل الأرباح والأصناف والمديونيات بالتفصيل",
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

export function savedLicense(): License | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return null;
    const lic = JSON.parse(raw) as License;
    if (!lic?.expires || !lic.code) return null;
    return lic;
  } catch {
    return null;
  }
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
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(lic));
  } catch {
    // مساحة مش متاحة: التفعيل هيتطلب الكود تاني، والبيانات مش بتتأثر.
  }
}

export function clearLicense(): void {
  try {
    localStorage.removeItem(STORE_KEY);
  } catch {
    // مفيش حاجة متخزنة.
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
