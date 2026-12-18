/**
 * هل النسخة دي من البرنامج هي نسختنا؟
 *
 * المقلّد بياخد الـAPK، يوقّعه بمفتاحه، وينشره باسمه. الكود مش هيتغيّر، بس التوقيع بيتغيّر. عشان كده
 * البرنامج بيسأل أندرويد عن شهادة توقيع النسخة اللي شغّالة، ويقارنها بالشهادتين اللي بنوزّع بيهم:
 *
 *  - 14:B3:…:96 — مفتاح التطوير المثبّت في الريبو، وهو مفتاح كل نسخة مباشرة وكل تحديث على
 *    موبايلات المستخدمين (build.sh بيفشل لو المفتاح اختلف).
 *  - CB:29:…:92 — مفتاح نسخة أمازون، وكل تحديث عليها لازم يكون بيه.
 *
 * الشهادتين مقفولين في `android-apk/build.sh` (EXPECTED_CERT_SHA256 / AMAZON_CERT_SHA256) أصلاً،
 * فمفيش نسخة بتطلع بمفتاح تالت: البناء بيقف قبل ما ينشر.
 *
 * القاعدة: `unknown` مش `foreign`. الويب مالهاش شهادة توقيع، والـAPK القديم اللي قبل الإضافة دي
 * مش بيرد على السؤال — الاتنين ما بيتقفلوش. القفل بس لما الشهادة تكون موجودة وواضحة إنها مش بتاعتنا.
 */

/** شهادات التوقيع المقبولة (SHA-256 بصيغة keytool: حروف كبيرة ومفصولة بـ«:»). */
export const ACCEPTED_CERTS: readonly string[] = [
  "14:B3:CC:C4:59:FF:B2:68:78:28:8A:9D:9A:D9:AA:A0:4F:FD:D0:B7:A1:45:D3:85:E6:70:88:B6:3E:12:03:96",
  "CB:29:EE:45:E4:A4:2C:52:D8:D4:59:3E:BE:A4:43:EE:19:DE:76:27:80:AB:BD:55:F6:12:8C:43:72:23:97:92",
];

const PLUGIN = "AppSignature";

/** الشهادة زي ما أندرويد رجّعها، أو null لو مش معروف (ويب، أو نسخة قديمة من غير البلجن). */
export async function appSignature(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; nativePromise?: (p: string, m: string, o?: unknown) => Promise<unknown> };
    }
  ).Capacitor;
  if (!cap?.isNativePlatform?.() || typeof cap.nativePromise !== "function") return null;
  try {
    const res = (await cap.nativePromise(PLUGIN, "get", {})) as { sha256?: string } | undefined;
    const value = String(res?.sha256 ?? "").trim().toUpperCase();
    return value || null;
  } catch {
    // بلجن مش موجود أو رفض يرد: مش معروف، مش مقلّد.
    return null;
  }
}

/** الشهادة مقبولة؟ (المجهولة مقبولة: مش دليل على تقليد). */
export function signatureAccepted(sha: string | null): boolean {
  if (!sha) return true;
  return ACCEPTED_CERTS.includes(sha.trim().toUpperCase());
}

/**
 * نسخة مقلّدة: الشهادة معروفة ومش بتاعتنا. الويب وAPK قديم بيرجّعوا false (مش دليل).
 */
export async function foreignBuild(): Promise<boolean> {
  const sha = await appSignature();
  if (!sha) return false;
  return !signatureAccepted(sha);
}
