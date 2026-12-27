/**
 * **البرنامج محلي بالكامل** (٢٠ ديسمبر ٢٠٢٦، قرار مينا: «ما احنا قلنا السيلفر يتلغي» · «صلح ده دلوقتي»).
 *
 * القاعدة: الحفظ بيخلص على الجهاز. السيرفر بيتستخدم في (١) النسخة الاحتياطية و(٢) شركة فيها أكتر من
 * مندوب — الحالة الوحيدة اللي فيها كتابة بتطلع من التليفون.
 *
 * اللي بيتوقف في الشركة اللي فيها مستخدم واحد: الإرسال، إعادة المحاولات، بانر «السيرفر رفض الحركة»،
 * وعدّاد «فيه حاجات لسه ما اتبعتتش». **ومفيش حذف لأي صف موجود**: الصفوف القديمة بتفضل زي ما هي،
 * ومتطبّقة على الجهاز، وبتفضل في النسخة الاحتياطية — بس ما بتتبعتش.
 */
/**
 * ثلاث حالات مش بولين:
 * - `unknown`: الفريق لسه ما وصلش (أو قراءته فشلت) ⇒ **ممنوع الإرسال**. الحركة بتتحفظ على الجهاز
 *   ومحدش بيبعت حاجة لحد ما نعرف الشركة فيها كام مندوب. البولين القديم كان بيسمح بدورة إرسال كل
 *   ١٥ ثانية قبل ما القرار يتاخد — يعني فواتير مينا كانت بتطلع للسيرفر في أول دقيقة من كل فتحة.
 * - `local`: الشركة فيها مستخدم واحد ⇒ مفيش إرسال خالص.
 * - `sync`: الشركة فيها أكتر من مندوب ⇒ المزامنة زي ما هي.
 */
type Mode = "unknown" | "local" | "sync";
/**
 * **الافتراضي `unknown`** — يعني «ممنوع الإرسال». الافتراضي `sync` كان بيفتح نافذة بين فتح البرنامج
 * وما الشل يعلن الحالة، ودورة إرسال كل ١٥ ثانية كانت تقدر تبعت فواتير في النافذة دي. اللي عايز
 * يبعت في تست بيقولها بنفسه (`setLocalOnly(false)` في `src/test/setup.ts`).
 */
let mode: Mode = "unknown";

/**
 * **قرار الشركة بيتحفظ على الجهاز** (٢٠ ديسمبر ٢٠٢٦). من غير الحفظ ده، كل فتحة بتبدأ «مش عارف»
 * ولازم تسأل السيرفر عن الفريق الأول — يعني نداء سيرفر في كل فتحة، وده اللي مينا رفضه:
 * «مش عايزين نبعت ده اصلا للسيرفر حاجه ولا ياخذ من السيلفر حاجه».
 */
const MODE_KEY = "local-only:v1";

function readStoredMode(): Mode {
  try {
    if (typeof localStorage === "undefined") return "unknown";
    const raw = localStorage.getItem(MODE_KEY);
    return raw === "1" ? "local" : raw === "0" ? "sync" : "unknown";
  } catch {
    return "unknown";
  }
}

/** قرار محفوظ من فتحة سابقة: ما بينزلش لـ«مش عارف» لو قراءة الفريق فشلت. */
let pinned = false;
{
  const stored = readStoredMode();
  if (stored !== "unknown") {
    mode = stored;
    pinned = stored === "local";
  }
}

export function setLocalOnly(on: boolean): void {
  mode = on ? "local" : "sync";
  // القرار المحلي بس هو اللي بيتثبّت: «مزامنة» ممكن ترجع «مش عارف» لو قراءة الفريق فشلت.
  pinned = on;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(MODE_KEY, on ? "1" : "0");
  } catch {
    /* مش قادر يفتكر: القرار بيفضل للجلسة دي بس */
  }
}

/**
 * **اختيار صريح من المستخدم ما بيتلغيش في صمت** (٢٧ ديسمبر ٢٠٢٦، مينا: «أمال فين المحلي اللي بتقول
 * عليه»).
 *
 * `route.tsx` كان بيكتب فوق `local-only:v1` بقرار عدد الأعضاء في **كل فتحة**، فاللي اختار «على الجهاز
 * ده» كان بيرجع مزامنة لوحده في أول ريفريش. دلوقتي الاختيار الصريح ليه مفتاحه الخاص، والقرار
 * التلقائي بيشتغل بس لما مفيش اختيار صريح.
 */
const USER_KEY = "local-only:user:v1";

function readUserChoice(): boolean | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(USER_KEY);
    return raw === "1" ? true : raw === "0" ? false : null;
  } catch {
    return null;
  }
}

/** اختيار المستخدم بنفسه (زرار «على الجهاز ده» أو أي إعداد صريح): بيتحفظ وبيعلّي على التلقائي. */
export function setLocalOnlyByUser(on: boolean): void {
  setLocalOnly(on);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(USER_KEY, on ? "1" : "0");
  } catch {
    /* مش قادر يفتكر: الاختيار بيفضل للجلسة دي بس */
  }
}

/** القرار التلقائي من عدد أعضاء الفريق — **ما بيلمسش اختيار صريح**. بيرجّع هل طبّق. */
export function applyAutoLocalOnly(on: boolean): boolean {
  if (readUserChoice() !== null) return false;
  setLocalOnly(on);
  return true;
}

export function setTeamUnknown(): void {
  // قرار محفوظ ما بيترجعش لـ«مش عارف»: قراءة فريق فشلت ≠ الشركة بقت مش معروفة.
  if (pinned) return;
  mode = "unknown";
}

/**
 * **الوضع المحلي = صفر نداءات سيرفر** (٢٠ ديسمبر ٢٠٢٦، قرار مينا: «احنا مش عايزين نبعت ده اصلا
 * للسيرفر حاجه ولا ياخذ من السيلفر حاجه»).
 *
 * الحارس على مستوى `fetch` نفسه، مش على مستوى كل دالة: أي مسار جديد بيتكتب بكرة بيمر من هنا، فما
 * ينفعش ينسى الشرط. الاستثناء الوحيد: `withNetworkAllowed` — بيتنادى بس للنسخة الاحتياطية اللي
 * بيطلبها المستخدم بنفسه (درايف).
 */
export class LocalOnlyNetworkError extends Error {
  constructor() {
    super("local-only: مفيش نداءات سيرفر في وضع الشركة ذات المستخدم الواحد");
    this.name = "LocalOnlyNetworkError";
  }
}

let allowDepth = 0;

/** استثناء صريح ومحدود: العمليات اللي المستخدم طلبها بنفسه (نسخة درايف). */
export function withNetworkAllowed<T>(fn: () => Promise<T>): Promise<T> {
  allowDepth += 1;
  return fn().finally(() => {
    allowDepth -= 1;
  });
}

/** هل النداء ده مسموح دلوقتي؟ (بيتستخدم في الحارس وفي التست). */
export function networkBlockedNow(): boolean {
  return mode === "local" && allowDepth === 0;
}

let guardInstalled = false;

export function installLocalOnlyNetworkGuard(): void {
  if (guardInstalled) return;
  const g = globalThis as unknown as { fetch?: typeof fetch };
  if (typeof g.fetch !== "function") return;
  const real = g.fetch.bind(globalThis);
  guardInstalled = true;
  g.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    if (networkBlockedNow()) return Promise.reject(new LocalOnlyNetworkError());
    return real(input, init);
  }) as typeof fetch;
}

export function isLocalOnly(): boolean {
  return mode === "local";
}

/**
 * **«مش عارف» مش «محتاجة نت»** (٢٧ ديسمبر ٢٠٢٧، مينا: شركته فيها عضو واحد والرسالة بتطلب نت).
 *
 * `mode` بيبدأ `unknown` لحد ما الفريق يوصل. الكود كان بيسأل `!isLocalOnly()`، فـ«مش عارف» كانت
 * بتتعامل زي المزامنة: زرار تنزيل ورسالة «محتاج نت» على برنامج محلي. الكلام عن النت وزرار التنزيل
 * مسموحين بس لما الوضع يتحسم **مزامنة**؛ غير كده الشاشة تقرا من الجهاز وتسكت.
 */
export function networkWordsAllowed(): boolean {
  return mode === "sync";
}

/**
 * **قاعدة واحدة لكل نص «مستني»** (٢٠ ديسمبر ٢٠٢٦، مينا: «مفيش حاجة تبان إنها مستنية»).
 *
 * في الوضع المحلي مفيش إرسال ومفيش تنزيل، فمفيش «مستني يتبعت» ولا «مستني ينزل» ولا «ناقص».
 * أي نص من النوع ده بيطلع بس لما الوضع فيه سيرفر فعلاً. المكان الوحيد اللي بيتحدد فيه ده هو هنا،
 * عشان ما يبقاش كل شاشة بتقرر لوحدها.
 */
export function showsQueueWords(): boolean {
  return !isLocalOnly();
}

/** الإرسال مسموح؟ (لازم قرار مؤكد: شركة فيها أكتر من مندوب) */
export function mayPush(): boolean {
  return mode === "sync";
}

/** شركة فيها مستخدم واحد (أو مفيش فريق لسه) ⇒ محلي بالكامل. أكتر من واحد ⇒ المزامنة زي ما هي. */
/**
 * **القرار على إجابة حقيقية بس** (٢٠ ديسمبر ٢٠٢٦): `teamQuery` بترجّع `{me:null, members:[]}` لما
 * القراءة تفشل، وعدّها «مستخدم واحد» كان بيحوّل شركة فيها مندوبين لمحلي في الجلسة دي — وكل حركة
 * بتتخزن عليها `local` وما بتتبعتش أبدًا حتى بعد ما الفريق يوصل. «مفيش إجابة» ≠ «مستخدم واحد».
 */
export function localOnlyForTeam(
  team: { me?: unknown; members?: unknown[] } | null | undefined,
): boolean {
  if (!team?.me) return false;
  const members = Array.isArray(team.members) ? team.members.length : 0;
  return members <= 1;
}
