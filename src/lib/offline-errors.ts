import { humanError, screenText } from "@/lib/screen-text";
/**
 * The one thing a screen or a save can say when the answer needs the connection.
 *
 * Two different situations look the same to the code and must not look the same to the person:
 * a save the server refused (a permission, a duplicate name) is a real answer and is shown as it
 * is, while a request that never reached the server is not an answer at all. Everything that
 * touches the network decides through here, so a lost connection never turns into
 * "تعذر الحفظ" with no way forward.
 */

/** Thrown by a screen whose figures cannot be worked out from what is saved on the device. */
export class NeedsConnectionError extends Error {
  constructor(message = "needs connection") {
    super(message);
    this.name = "NeedsConnectionError";
  }
}

/**
 * An invoice whose lines are not on the device: the header alone would print a bill with no items,
 * which reads as a real invoice with nothing on it. Its own message, because the way out is
 * different from a screen that just needs the connection.
 */
export class InvoiceOfflineError extends Error {
  constructor(message = "invoice items not on device") {
    super(message);
    this.name = "InvoiceOfflineError";
  }
}

export const isOnline = (): boolean => (typeof navigator === "undefined" ? true : navigator.onLine);

/**
 * P56: the connection dropped in the middle of a request.
 *
 * A phone that loses its signal does not fail a request — it leaves it hanging until the socket
gives up, which on a weak link is tens of seconds of the app looking like it is working on something
he never asked for. The queues therefore cancel their attempt the moment the phone says it is
offline, and the document stays where it is **without counting as an attempt**: being offline is
not the document's fault.
 */
export class OfflineNowError extends Error {
  constructor(message = "offline — the request was cancelled") {
    super(message);
    this.name = "OfflineNowError";
  }
}

/**
 * هل الكود ده رد من السيرفر، ولا رقم `DOMException` القديم؟
 *
 * `AbortError` بيحمل `code = 20` للتوافق القديم، وPostgREST بيرمي `code` نصّي زي `23505`/`42501`.
 * حارس مكتوب `!err.code` بيقرا العشرين كأنه رد سيرفر، فالانقطاع الحقيقي بيخرج من التصنيفين — لا
 * إلغاء ولا انقطاع — والشاشة تقول «حدث خطأ» بدل «الصفحة دي محتاجة نت» (٢٠ ديسمبر ٢٠٢٦).
 */
function isServerCode(code: unknown): boolean {
  if (code === undefined || code === null || code === "") return false;
  return !(code === 20 || code === "20" || code === "ABORT_ERR");
}

/**
 * الكلمات اللي معناها «الطلب ما وصلش للسيرفر» — في مكان واحد (٢٠ ديسمبر ٢٠٢٦).
 *
 * نفس اللستة كانت مكتوبة بالإيد في خمس حتت، وكل نسخة ناقصة كلمة: `blankReason` و`isNetworkFailure`
 * كانوا ناقصين `connection` و`lost`، و`invoiceSendProblem` و`restoreFailureReason` كمان. يعني
 * «connection lost» — أشهر رسالة انقطاع — كانت بتخرج من التصنيف في كل مكان. اللي محتاج معنى تاني
 * (زي `blankReason` اللي بتعتبر الإلغاء سبب من أسباب «مش على الجهاز») بيزوّد شرطه فوق دي.
 *
 * **«refused» لوحدها مش دليل رابط** (٢٠ ديسمبر ٢٠٢٦). الكلمة كانت في اللستة عشان
 * `net::ERR_CONNECTION_REFUSED`، لكن `connection` و`ERR_CONNECTION_REFUSED` بيغطّوها، والكلمة
 * لوحدها بتخلي أي رفض من السيرفر فيه «refused» (زي «insert refused» أو «request refused by policy»)
 * يتقري انقطاع: الطابور يعدّه «مستني» ويعيد المحاولة كل دورة من غير ما يعدّ رفض ولا مرة،
 * فالمستند ما بيوصلش لـ«مرفوض» وعمره ما بيسكت — وده بالظبط التجميد اللي مينا شكا منه (١٧ ديسمبر).
 */
export const NETWORK_WORDS =
  /network|connection|fetch|timeout|load failed|offline|lost|reset|econnrefused|unreachable/i;

/**
 * **السيرفر نفسه مش موجود** (٢٣ ديسمبر ٢٠٢٦، مينا: كروت الفواتير بتقول «فشل الإرسال» والسيرفر واقع).
 *
 * Cloudflare بيرد 530 وجسمه «error code: 1016» لما الأصل ما يتردّش عليه. الرسالة دي مفيهاش كلمة من
 * كلمات `NETWORK_WORDS` ومفيش كود PostgREST، فـ`isNetworkFailure` كانت بتقراها **رفض**: المستند
 * بيتعلّم «محتاج تدخلك»، والمحاولات بتزيد لحد `stuck`، والسبب عطل سيرفر مش غلطة حد.
 *
 * الحالة دي **انقطاع**: المستند بيفضل على الجهاز، وما بتزيدش محاولاته، والشاشة تقول الحقيقة.
 */
const SERVER_UNREACHABLE =
  /error code:?\s*10(?:16|20|14)|upstream_unreachable|service (?:temporarily )?unavailable|bad gateway|gateway time-?out|origin (?:is )?unreachable|web server is down/i;

/** The words for a document that is safe on the device while the server itself is down. */
export const SERVER_UNREACHABLE_NOTE = "السيرفر مش متاح دلوقتي — المستندات محفوظة على الجهاز وهتتبعت لوحدها";

export function isServerUnreachable(e: unknown): boolean {
  const err = e as { status?: number | string | null; statusCode?: number | string | null; code?: string | number | null; message?: string } | null;
  const status = Number(err?.status ?? err?.statusCode ?? NaN);
  if (Number.isFinite(status) && status >= 500 && status <= 599) return true;
  // PostgREST sometimes carries the HTTP status in `code` (a number or a numeric string).
  const asCode = Number(err?.code);
  if (Number.isFinite(asCode) && asCode >= 500 && asCode <= 599) return true;
  return SERVER_UNREACHABLE.test(String(err?.message ?? e ?? ""));
}

export function isOfflineNow(e: unknown): boolean {
  return e instanceof OfflineNowError;
}

/**
 * Runs a request that gives up the instant the phone goes offline.
 *
 * `withDeadline` alone stops the **waiting**; the request itself stays in the air until its own
timeout, and every attempt made while the link is down is another socket opened for nothing. This
rejects on the `offline` event (or at once, if the phone is already offline) so the queue can move
on to the next beat instead of sitting on a request that cannot land.
 */
export function cancelWhenOffline<T>(p: Promise<T>, online: () => boolean = isOnline): Promise<T> {
  // `false` only: a shell that answers nothing about its connection is not a phone that is offline.
  if (online() === false) return Promise.reject(new OfflineNowError());
  if (typeof window === "undefined") return p;
  return new Promise<T>((resolve, reject) => {
    const off = () => reject(new OfflineNowError());
    window.addEventListener("offline", off);
    p.then(
      (value) => {
        window.removeEventListener("offline", off);
        resolve(value);
      },
      (error) => {
        window.removeEventListener("offline", off);
        reject(error);
      },
    );
  });
}

/**
 * هل ده التطبيق بيلغي طلبه بنفسه، ولا الرابط ساقط؟
 *
 * **الإلغاء مش انقطاع** (١٩ ديسمبر ٢٠٢٦). `AbortError` مالوش `code`، ورسالته فيها «aborted» —
 * فكان بيتصنّف «الشبكة ساقطة»: قراءة اتلغت (تنقّل، أو قراءة تانية قفلت الرابط) كانت بتقفل
 * الرابط ٢٠ ثانية وتلغي القراءات التانية، وكل واحدة منهم تلغي اللي بعدها. على شاشة الأصناف ده
 * كان بيخلي القايمة ترجع `[]` والشاشة تقول «لا توجد أصناف» والصنف موجود على السيرفر.
 */
export function isCancellation(e: unknown): boolean {
  // `OfflineNowError` معناه إن الجهاز أوفلاين فعلًا: ده حال الرابط، مش إلغاء.
  if (e instanceof OfflineNowError) return false;
  const err = e as { name?: string; code?: string | number | null; message?: string } | null;
  if (!err) return false;
  /**
   * **دليل الشبكة الأول، وبعدها الكود والاسم** (١٩ ديسمبر ٢٠٢٦).
   *
   * `fetch` بيرمي `TypeError: Network connection aborted` عند انقطاع حقيقي، وفيه كلمة «aborted»؛
   * و`DOMException` بكود ٢٠ ممكن تكون رسالتها «connection lost». لو الكود أو الاسم اتاخدوا الأول،
   * انقطاع حقيقي يتصنّف إلغاء والبرنامج يعيد للأبد بدل ما ياخد نسخة الجهاز. والنتيجة اللي ممنوعة
   * هي الحالة التالتة: خطأ **مش إلغاء ومش انقطاع** ⇒ الشاشة تعرض «حدث خطأ» بدل بيانات.
   */
  const message = String(err.message ?? "");
  if (NETWORK_WORDS.test(message)) return false;
  if (err.code === 20 || err.code === "20" || err.code === "ABORT_ERR") return true;
  return err.name === "AbortError" || err.name === "CancelledError";
}

/** A failure of the connection, not a refusal by the server: PostgREST errors carry a code. */
export function isNetworkFailure(e: unknown): boolean {
  if (e instanceof NeedsConnectionError) return true;
  if (isOfflineNow(e)) return true;
  // الإلغاء مش دليل على إن الرابط ساقط: لو الجهاز نفسه بيقول إنه أوفلاين، أيوه؛ غير كده لأ.
  if (isCancellation(e)) return !isOnline();
  if (!isOnline()) return true;
  const err = e as { code?: string | number | null; message?: string } | null;
  /**
   * **كود `DOMException` مش رد من السيرفر** (٢٠ ديسمبر ٢٠٢٦).
   *
   * `AbortError` بيحمل `code = 20` للتوافق القديم، و`!err.code` كانت بتقراه كأنه كود PostgREST
   * فترجّع «مش انقطاع». ومع إن `isCancellation` بقت تعرف «connection lost» من الرسالة، النتيجة
   * كانت لسه الحالة التالتة: لا إلغاء ولا انقطاع ⇒ «حدث خطأ» على شاشة كان المفروض تقول نت.
   * الحالة دي هي بالظبط اللي بيحصلها الرابط لما يفصل والتليفون لسه بيقول إنه متصل (واي فاي من غير
   * إنترنت)، و`navigator.onLine` ساعتها `true` فالفحص اللي فوق مش بينقذها.
   */
  // السيرفر الواقع مش رفض: 530/1016 و5xx كلها انقطاع، قبل أي تصنيف تاني.
  if (isServerUnreachable(e)) return true;
  return !isServerCode(err?.code) && NETWORK_WORDS.test(String(err?.message ?? e));
}

/** The words for an action that needs the connection. Arabic is the key, like every other string. */
export const NEEDS_CONNECTION = "العملية دي محتاجة نت — جرّب لما الشبكة ترجع";
/** The words for a record that did not reach the server, in the app's own language. */
export const SEND_FAILED = "فشل الإرسال — بيحاول تاني لوحده";

/**
 * What a person may read about a failed save: Arabic if the app wrote it, and never a raw
 * exception. "TypeError: Failed to fetch" is a developer string, not a message to a rep.
 */
export function userFacingError(e: unknown): string {
  return humanError(e, SEND_FAILED);
}

/**
 * The words for a screen whose figures are not on the device.
 *
 * **«محتاجة نت» كانت مضلّلة** (٢٠ ديسمبر ٢٠٢٦): الشاشة بتقولها والجهاز متصل، واللي ناقص هو
 * **البيانات** مش الاتصال. مينا بيقرا الرسالة ويقول «البرنامج عايز نت» وده عكس قاعدته. النص بقى
 * يقول اللي ناقص فعلًا، و«مفيش اتصال» بتتقال في مكانها لما يكون فيه أوفلاين حقيقي.
 */
export const NEEDS_CONNECTION_PAGE = "الصفحة دي محتاجة تنزيل بياناتها على الموبايل";

/**
 * How long the app waits for the network before it answers from what the device has.
 *
 * A phone can say it is online while nothing goes through (Wi-Fi with no internet, a dead route).
 * Those requests do not fail, they hang, and a screen waiting on one is stuck on a spinner for as
 * long as the phone stays that way. Six seconds is longer than a slow but real connection needs.
 */
export const NETWORK_WAIT_MS = 4000;

/**
 * Runs `p`, or gives up after `ms` and answers null.
 *
 * A promise cannot be recalled, so a losing request here is left to finish alone: use
 * `withDeadlineAbort` for anything that can be cancelled.
 */
/**
 * **بيقبل أي حاجة شبيهة بالوعد، مش `Promise` بالحرف** (٢٩ ديسمبر ٢٠٢٦): نداء supabase بيرجّع
 * `PostgrestFilterBuilder` (فيه `then` بس مش `Promise`)، و`supabase.rpc(...)` مع `withDeadline`
 * كان بيوقع بوابة الـtsc في البناء: «Type 'PostgrestFilterBuilder<…>' is not assignable to
 * parameter of type 'Promise<unknown>'». التنفيذ واحد؛ النوع بس اللي كان ضيّق زيادة.
 */
export async function withDeadline<T>(p: PromiseLike<T>, ms = NETWORK_WAIT_MS): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Runs `start(signal)` and answers null after `ms`, cancelling the request as it gives up.
 *
 * Giving up used to only stop the waiting: the abandoned download kept asking the server for page
 * after page on a connection that was already too slow to answer the first one, and every screen
 * that timed out left another one running. On a weak link that is what kept every list on the
 * device copy. The signal is passed into the request, so giving up really stops it.
 */
export async function withDeadlineAbort<T>(
  start: (signal: AbortSignal) => Promise<T>,
  ms = NETWORK_WAIT_MS,
  controller: AbortController = new AbortController(),
  /**
   * هل الإلغاء عند انتهاء المهلة؟ لما النسخة المحفوظة موجودة أو إحنا في تنزيل، لأ: بنبطّل نستنى
   * بس، والطلب بيكمل في الخلفية. الإلغاء في الحالة دي كان بيرجّع CancelledError ويوقف التنزيل.
   */
  abortOnDeadline = true,
): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      start(controller.signal),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          if (abortOnDeadline) {
            noteAbort("deadline");
            controller.abort();
          }
          resolve(null);
        }, ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * سجل مين ألغى الطلب. الإلغاء في التطبيق كان مجهول المصدر، والرسالة كانت تقول «اتلغى من جوه
 * التطبيق» من غير اسم. التسجيل ده بيخلّي السبب مكتوب.
 */
const abortReasons: string[] = [];
export function noteAbort(reason: string): void {
  abortReasons.push(`${new Date().toISOString()} ${reason}`);
  if (abortReasons.length > 20) abortReasons.shift();
}
export function lastAbortReason(): string | null {
  return abortReasons.length ? abortReasons[abortReasons.length - 1]!.split(" ")[1] ?? null : null;
}

/**
 * Why a screen could not be filled in, said honestly. Three different situations used to read the
 * same on screen: the browser really is offline, the figures are simply not on this device yet, or
 * something else failed. Telling an online person their network is gone is the worst of the three —
 * it sends them to fix a connection that is fine.
 */
export type BlankReason = "loading" | "offline" | "not-on-device" | "other";

export function blankReason(e: unknown, online: boolean = isOnline()): BlankReason {
  // A suspension is not a failure: it is a screen still fetching. Anything else keeps its meaning.
  if (isThenable(e)) return "loading";
  const err = e as { code?: string | number | null; message?: string } | null;
  /**
   * **نفس دليل الرابط، مش نسخة تانية منه** (٢٠ ديسمبر ٢٠٢٦).
   *
   * الحارس هنا كان `!err.code` كمان، والregex كان ناقص `connection` و`lost` — يعني أشهر رسالة
   * انقطاع في الدنيا («connection lost») ما كانتش بتتحسب رابط أصلًا: الشاشة تقول «حدث خطأ. حاول
   * مرة أخرى» بدل «الصفحة دي محتاجة نت»، وحتى والتليفون أوفلاين فعلًا.
   */
  const message = String(err?.message ?? e);
  const looksNetworky = !isServerCode(err?.code) && (NETWORK_WORDS.test(message) || /abort/i.test(message));
  // A screen that says it needs the connection has to mean it. Being offline used to be enough on
  // its own, so every thrown error on a phone with no signal wore the connection words — a code
  // bug was reported as a network problem and the person was sent to fix a network that was fine.
  if (e instanceof NeedsConnectionError || looksNetworky) {
    return online ? "not-on-device" : "offline";
  }
  return "other";
}

/**
 * The failure itself, short enough to read on a phone. Shown under the headline so a screen that
 * says «حدث خطأ» also says which error: guessing from a screenshot cost a whole evening.
 */
export function errorDetail(e: unknown): string {
  const err = e as { code?: unknown; message?: unknown; name?: unknown } | null;
  const message = String(err?.message ?? (typeof e === "string" ? e : "")).trim();
  const name = typeof err?.name === "string" ? err.name.trim() : "";
  const code = typeof err?.code === "string" && err.code.trim() ? err.code.trim() : "";
  const named = name && name !== "Error" ? name : "";
  // Never blank. A thrown error with no message is exactly the case where the screen has to say
  // something, because it is the case we cannot guess: message, else the constructor, else a marker.
  const base = message || named || "خطأ بدون رسالة";
  const head = named && message ? `${named}: ${message}` : base;
  const text = [head, code ? `(${code})` : ""].filter(Boolean).join(" ");
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

/**
 * The same failure, written for the person holding the phone.
 *
 * **«NeedsConnectionError: …» على شاشة موبايل مش كلام عميل** (٢٠ ديسمبر ٢٠٢٦): سطر التفاصيل كان
 * بيطبع `${name}: ${message}`, يعني اسم كلاس إنجليزي فوق شاشة عربية. المندوب مش هيفهم حاجة، ومينا
 * قاعدته إن أي حاجة غريبة على الشاشة = عيب. التفاصيل الكاملة بتتسجل في الـconsole للتشخيص
 * (`errorDetail`), واللي بيظهر رسالة عربية بس، من غير أي اسم نوع استثناء ولا كود.
 */
/**
 * نص مطوّرين: رسالة React المصغّرة، لينك react.dev، أو أي جملة إنجليزية من مكتبة.
 *
 * شاشة الخطأ كانت بتعرض «Minified React error #310; visit https://react.dev/errors/310 …» لصاحب
 * المحل (٢٣ ديسمبر ٢٠٢٦). ده كلام موجّه لمطوّر، مش سبب يقدر يعمله حاجة — بيتكتب في الكونسول بس.
 */
const DEVELOPER_TEXT =
  /minified react error|react\.dev\/errors|https?:\/\/|invariant violation|maximum update depth|is not a function|cannot read propert|undefined is not|stack trace|unhandled/i;

export function userFacingDetail(e: unknown): string {
  const err = e as { message?: unknown } | null;
  const raw = String(err?.message ?? (typeof e === "string" ? e : "")).trim();
  // شيل أي بادئة بصيغة نوع استثناء: «NeedsConnectionError: …» أو «TypeError: …».
  const withoutName = raw.replace(/^[A-Za-z_$][\w$.]*(?:Error|Exception)\b\s*:?\s*/i, "").trim();
  if (DEVELOPER_TEXT.test(raw) && !/[\u0600-\u06FF]/.test(raw)) return "";
  /**
   * **نفس الحاجز بيتطبق هنا** (٢٣ ديسمبر ٢٠٢٦): `DEVELOPER_TEXT` كانت بتمنع نص مطوّرين إنجليزي،
   * بس جملة عربية ملزوق فيها «error code: 1016» كانت بتعدّي زي ما هي. `screenText` بتشيل القطع
   * التقنية من الجملة العربية وبتسيب العربي.
   */
  const cleaned = screenText(withoutName, "");
  if (!cleaned) return "السبب مش واضح على الشاشة — جرّب تاني، ولو فضل الخطأ ابعتلنا صورة الشاشة.";
  return cleaned;
}

/** React suspends by throwing the promise itself, not an Error: it has no message and no code. */
export function isThenable(e: unknown): boolean {
  return (
    !!e &&
    (typeof e === "object" || typeof e === "function") &&
    typeof (e as { then?: unknown }).then === "function"
  );
}

/**
 * The server said the caller is not signed in, or has no company yet. That is not a verdict on the
 * invoice: a fresh sign-in fixes it, so it must never be counted as a refusal and parked.
 */
/**
 * A payment the device already recorded. The voucher's id is made on the phone, so a second send of
 * the same voucher is refused by the database as a duplicate key — which means the money is in, not
 * that anything failed.
 */
export function alreadyRecorded(e: unknown): boolean {
  const err = e as { code?: string; message?: string } | null | undefined;
  return String(err?.code ?? "") === "23505" && /payments/i.test(String(err?.message ?? ""));
}

/**
 * A document that used up its own deadline in the queue.
 *
 * A deadline is about **one** document, not the link: the request took longer than we are willing to
 * hold the queue for it. It used to be read as a network failure, and a network failure stops the
 * whole pass — so one heavy document (a receipt photo on a weak link) kept every other document
 * behind it forever, every 15 seconds, with nothing written down (Mena, 16 December 2026).
 */
export class DocumentDeadlineError extends Error {
  constructor(what: string) {
    super(what);
    this.name = "DocumentDeadlineError";
  }
}

export function isDocumentDeadline(e: unknown): boolean {
  return (e as { name?: string } | null)?.name === "DocumentDeadlineError";
}

export function isSessionProblem(e: unknown): boolean {
  const err = e as { message?: unknown; code?: unknown } | null;
  const text = `${String(err?.message ?? (typeof e === "string" ? e : ""))} ${String(err?.code ?? "")}`;
  return /not authenticated|no company|jwt expired|invalid claim/i.test(text);
}

/**
 * What the server actually said, kept beside the Arabic line so a failure that repeats can be read
 * and reported without anyone guessing: the message plus its code, trimmed. Never a stack.
 */
/**
 * سبب رفض تحويل نوع الفاتورة، بالعربي لو معروف.
 *
 * `KindSwitchError` بتحمل خطأ الـRPC في `cause`، و`set_invoice_kind` بيرفض بأربع جمل مختلفة، وكل
 * واحدة ليها حل مختلف: «عليها مرتجع» معناها امسحها واعملها من جديد، «مش فاتورة بيع» معناها التحويل
 * مش منطبق عليها أصلًا. من غير السبب إحنا بنخمّن.
 */
export function kindSwitchCause(e: unknown): string {
  const cause = (e as { cause?: unknown } | null)?.cause;
  const text = String((cause as { message?: unknown } | null)?.message ?? (typeof cause === "string" ? cause : "")).trim();
  if (!text) return "";
  const known: [RegExp, string][] = [
    [/not authenticated|jwt expired/i, "مش مسجل دخول"],
    [/no company/i, "مفيش شركة مربوطة بالحساب"],
    [/not a sale/i, "دي مش فاتورة بيع"],
    [/invoice has returns and cannot change type/i, "الفاتورة دي عليها مرتجع، فمينفعش نوعها يتغيّر"],
    [/invoice not found/i, "الفاتورة الأصلية مش موجودة على السيرفر"],
  ];
  for (const [re, words] of known) if (re.test(text)) return words;
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

export function rawProblem(e: unknown): string {
  const err = e as { message?: unknown; code?: unknown; details?: unknown } | null;
  // خطأ التطبيق نفسه مش السيرفر: سطر «من السيرفر» بيعرض سببه الحقيقي (خطأ الـRPC) بدل الإنجليزي
  // العام «kind switch failed» اللي ما كانش بيقول أي شرط رفض.
  if (/kind switch failed/i.test(String(err?.message ?? (typeof e === "string" ? e : "")))) {
    return kindSwitchCause(e);
  }
  const parts = [
    String(err?.message ?? (typeof e === "string" ? e : "")).trim(),
    typeof err?.code === "string" && err.code.trim() ? `(${err.code.trim()})` : "",
    String(err?.details ?? "").trim(),
  ].filter(Boolean);
  const text = parts.join(" ") || "no message from the server";
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * Why a queued invoice did not go, in his words. A server refusal is a real answer and has to say
 * what is wrong with this invoice; «راجعها وحاول لاحقاً» told him nothing he could act on.
 */
export function invoiceSendProblem(e: unknown): string {
  const raw = String((e as { message?: string } | null)?.message ?? e ?? "").trim();
  const known: [RegExp, string][] = [
    // السيرفر واقع: مش غلطة في المستند، والمستند محفوظ. السطر ده قبل أي سبب تاني.
    [SERVER_UNREACHABLE, SERVER_UNREACHABLE_NOTE],
    [/invoice number is not in your reserved range|invalid invoice number/i, "رقم الفاتورة مش مقبول — هيتغير ويتحول لوحده"],
    [/duplicate key/i, "الفاتورة متسجلة قبل كده"],
    [/invalid paid amount/i, "المدفوع أكبر من إجمالي الفاتورة"],
    [/invalid discount/i, "الخصم أكبر من إجمالي الفاتورة"],
    [/quantity must be greater than zero/i, "بند بكمية صفر"],
    [/invalid original invoice/i, "الفاتورة الأصلية للمرتجع مش صح"],
    [/price cannot be negative/i, "سعر بالسالب"],
    [/not a member|no company/i, "الحساب مش مربوط بشركة"],
    [/not authenticated|jwt expired/i, "الجلسة انتهت — سجّل دخول والفاتورة هتتبعت لوحدها"],
    [/invoice needs at least one item/i, "الفاتورة مفيش فيها ولا بند"],
    [/invoice has returns and cannot be edited/i, "الفاتورة عليها مرتجعات ومينفعش تتعدل"],
    // الفاتورة اتعدلت على جهاز تاني: التعديل ده مبني على نسخة قديمة، وإعادة إرساله مش هتنجح أبدًا.
    [
      /اتعدلت على جهاز تاني/,
      "الفاتورة اتعدلت على جهاز تاني بعد ما فتحتها — افتحها من جديد وشوف آخر نسخة قبل ما تعدل",
    ],
    // الرسالة دي التطبيق هو اللي بيكتبها، مش السيرفر (data.ts: KindSwitchError). كانت بتوصل لمينا
    // إنجليزي «kind switch failed» في سطر «من السيرفر»، فيقراها كأن القاعدة باظت.
    [
      /kind switch failed/i,
      "الفاتورة دي مش بتتحول من نقدي لآجل بعد ما اتحفظت — سيبها زي ما هي، أو شيل التعديل واعملها من جديد",
    ],
    [/invoice not found/i, "الفاتورة الأصلية مش موجودة على السيرفر"],
    /**
     * **السيرفر واقع مش «فشل إرسال»** (٢٣ ديسمبر ٢٠٢٦): مينا شاف على الكارت «فشل الإرسال — يحاول
     * تاني لوحده» وجنبه `The project's backend is paused or unreachable (upstream_unreachable)`
     * و`error code: 1016`. الجملتين دول معناهم واحد: السيرفر نفسه مش متاح، والبرنامج بيحاول لوحده.
     * الحالة تتقال مرة واحدة، بالعربي، وبالكلام ده بالظبط.
     */
    [/upstream_unreachable|backend is paused|paused or unreachable|error code\s*[:#]?\s*\d+|\b50[234]\b/i, "السيرفر مش متاح — هنجرّب تاني لوحده"],
    // The server refused the row itself. «فشل الإرسال — بيحاول تاني لوحده» promised a retry that can
    // never work and named nothing: these say what is wrong.
    [/row-level security|permission denied|not authorized|42501/i, "السيرفر مش سامح للحساب ده يكتب الفاتورة — محتاجة صلاحية"],
    [/violates foreign key|23503/i, "الفاتورة مربوطة بحاجة مش موجودة على السيرفر (مخزن أو عميل)"],
    [/violates check constraint|not-null constraint|null value in column|23502/i, "فيه خانة ناقصة أو قيمة مش مقبولة في الفاتورة"],
    [/duplicate key|23505/i, "الفاتورة متسجلة قبل كده على السيرفر"],
    [/could not find the function|does not exist|42883|PGRST202/i, "حفظ الفاتورة لسه مش جاهز على السيرفر — كلّم الدعم"],
    [/PGRST204|column .* does not exist/i, "فيه خانة في الفاتورة لسه مش موجودة على السيرفر"],
    [NETWORK_WORDS, "مستنية النت — هتتبعت لوحدها"],
    [/abort/i, "مستنية النت — هتتبعت لوحدها"],
    // The server's own refusals that carry no Arabic, taken from save_invoice: each of these used to
    // arrive as «فشل الإرسال» with nothing he could act on.
    [/invalid warehouse/i, "المخزن اللي الفاتورة عليه مش موجود على السيرفر — اختار مخزن تاني"],
    [/invalid invoice type/i, "نوع الفاتورة مش مقبول على السيرفر"],
    [/needs a manager/i, "المرتجع من غير الفاتورة الأصلية محتاج مدير يعمله"],
    [/invalid input syntax|22P02|22003|out of range/i, "فيه قيمة في الفاتورة السيرفر مش قادر يقراها"],
  ];
  for (const [re, text] of known) if (re.test(raw)) return text;
  return userFacingError(e);
}

/**
 * What a row that failed earlier says on screen now.
 *
 * The Arabic words above are worked out when a save fails. A row parked by an older build kept the
 * server's own English sentence instead - `new row violates row-level security policy for table
 * "invoices" (42501)` - and the app drew it as it was: a stuck invoice explained in a language the
 * man reading it does not use. The words are worked out again here, at the moment the row is drawn,
 * so every row already on the phone reads the same as a fresh failure.
 */
export function shownSendProblem(stored: string | null | undefined, what: "invoice" | "movement" = "invoice"): string | null {
  const text = String(stored ?? "").trim();
  if (!text) return null;
  // Already Arabic: it was written by this app and says what it means.
  if (/[\u0600-\u06FF]/.test(text)) return text;
  const words = invoiceSendProblem(text);
  // The same refusals reach vouchers and items, where «الفاتورة» would be the wrong noun.
  return what === "movement" ? words.replace("الفاتورة", "الحركة") : words;
}
