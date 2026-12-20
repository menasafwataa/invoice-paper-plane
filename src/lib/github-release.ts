/**
 * **النسخة المباشرة بتحدّث نفسها** (٢٠ ديسمبر ٢٠٢٦، قرار مينا: «لا احنا عايزين النسخه الثانيه تنزل
 * عادي ليه من امازون بس»).
 *
 * قبل كده كان في البرنامج فحص لـGitHub releases اتشال بقرار «التليفون بيتحدّث من أمازون وبس». القرار
 * ده فضل صح **لنسخة أمازون**، لكنه اتطبّق على النسخة العادية كمان — فمين نزّل الـAPK من صفحة
 * الإصدارات (اللي فيها إعلانات) بقى ما بيعرفش إن فيه أحدث، ويفضل على نسخة قديمة للأبد.
 *
 * القاعدة دلوقتي:
 * - **نسخة المتجر** (`VITE_STORE` مش فاضي): ما تسألش GitHub خالص، ومفيش إشعار ومفيش توجيه برّه المتجر.
 * - **النسخة العادية** (مفيش متجر): بتقرا آخر release من `menasafwataa/Almandoub-app`، بتقارن
 *   `versionCode` باللي في الجهاز، وبتطلع إشعار لما يكون فيه أحدث.
 * - فحص فاشل مش خبر: مفيش نت أو رد غريب ⇒ `null`، والفتح ما بيتعطّلش.
 */
import { buildStoreChannel, type StoreChannel } from "./store-channel";
import { isNativeApp } from "./native-bridge";
import versionCodeRaw from "../../android-apk/VERSION_CODE?raw";

const REPO = "menasafwataa/Almandoub-app";
const DISMISS_PREFIX = "github-update-dismissed:";
const CHECK_WAIT_MS = 8000;

interface Release {
  tag_name?: string | null;
  name?: string | null;
  html_url?: string | null;
  assets?: Array<{ name?: string | null; browser_download_url?: string | null }> | null;
}

export interface GithubUpdate {
  /** رقم النسخة الجديدة (versionCode) اللي في الـrelease. */
  versionCode: number;
  /** اسم الـrelease كما هو، عشان الشريط يقول «نزلت نسخة أحدث» بلا تفاصيل مخترعة. */
  tag: string;
  /** رابط ملف الـAPK في الـrelease، أو صفحة الـrelease لو مفيش ملف. */
  url: string;
}

/** رقم نسخة البرنامج اللي شغّال دلوقتي — من نفس الملف اللي البناء بيكتب منه. */
export function installedVersionCode(): number {
  const n = Number.parseInt(String(versionCodeRaw).trim(), 10);
  return Number.isFinite(n) ? n : 0;
}

/**
 * `versionCode` من الـrelease: الاسم فيه «(versionCode 21)» وهو الأدق، وبعده التاج `vc21-…`، وبعده
 * `1.9.24` (نستخدم آخر رقم فيه). صفر لو مفيش رقم مفهوم — والـrelease اللي بلا رقم مش «أحدث».
 */
export function releaseVersionCode(release: { tag_name?: string | null; name?: string | null }): number {
  const name = String(release.name ?? "");
  const fromName = /versionCode\s*(\d+)/i.exec(name);
  if (fromName) return Number.parseInt(fromName[1] ?? "0", 10);
  const tag = String(release.tag_name ?? "");
  const fromTag = /\bvc(\d+)\b/i.exec(tag);
  if (fromTag) return Number.parseInt(fromTag[1] ?? "0", 10);
  const numbers = tag.match(/\d+/g);
  const last = numbers?.[numbers.length - 1];
  return last ? Number.parseInt(last, 10) : 0;
}

/** رابط التنزيل: ملف APK في الـrelease، وإلا صفحة الـrelease. */
export function releaseDownloadUrl(release: {
  html_url?: string | null;
  assets?: Array<{ name?: string | null; browser_download_url?: string | null }> | null;
}): string {
  const apk = (release.assets ?? []).find((a) => String(a.name ?? "").toLowerCase().endsWith(".apk"));
  return apk?.browser_download_url ?? release.html_url ?? "";
}

/** الجلسة دي شافت الإشعار وقالت «بعدين»؟ الإسكات للجلسة بس: كل فتحة بتسأل تاني. */
function dismissed(versionCode: number): boolean {
  try {
    return sessionStorage.getItem(`${DISMISS_PREFIX}${versionCode}`) === "1";
  } catch {
    return false;
  }
}

export function dismissGithubUpdate(versionCode: number): void {
  try {
    sessionStorage.setItem(`${DISMISS_PREFIX}${versionCode}`, "1");
  } catch {
    /* التخزين مقفول: الإشعار ممكن يرجع في نفس الجلسة، وده أهون من إنه يختفي للأبد */
  }
}

/** النسخة دي تسأل GitHub أصلًا؟ نسخة المتجر لأ، ونسخة الويب لأ (بتتحدّث بإعادة تحميل). */
export function asksGithub(store: StoreChannel, native: boolean): boolean {
  return native && store === "";
}

type FetchJson = (url: string) => Promise<unknown>;

const defaultFetchJson: FetchJson = async (url) => {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), CHECK_WAIT_MS);
  try {
    const res = await fetch(url, {
      signal: stop.signal,
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
};

/**
 * أحدث نسخة على GitHub لو هي أحدث من اللي في الجهاز، وإلا `null`.
 *
 * كل حاجة هنا بترجع `null` بدل ما ترمي: الفحص ده مش مستحق إنه يوقف فتح البرنامج أو يطلع رسالة خطأ.
 */
export async function checkGithubUpdate(args: {
  store?: StoreChannel;
  native?: boolean;
  installed?: number;
  fetchJson?: FetchJson;
} = {}): Promise<GithubUpdate | null> {
  const store = args.store ?? buildStoreChannel();
  // الافتراضي: التطبيق المركّب بس. نسخة الويب ما بتعرضش شريط تنزيل APK — بتتحدّث بإعادة تحميل.
  const native = args.native ?? isNativeApp();
  if (!asksGithub(store, native)) return null;
  const installed = args.installed ?? installedVersionCode();
  const fetchJson = args.fetchJson ?? defaultFetchJson;
  let release: Release | null = null;
  try {
    release = (await fetchJson(`https://api.github.com/repos/${REPO}/releases/latest`)) as Release | null;
  } catch {
    return null;
  }
  if (!release) return null;
  const code = releaseVersionCode(release);
  // release بلا رقم أو أقدم/مساوي لللي في الجهاز: مفيش خبر.
  if (!code || code <= installed) return null;
  if (dismissed(code)) return null;
  const url = releaseDownloadUrl(release);
  if (!url) return null;
  return { versionCode: code, tag: String(release.tag_name ?? ""), url };
}
