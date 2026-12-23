/**
 * **حاجز النص الواحد** (٢٣ ديسمبر ٢٠٢٦).
 *
 * مينا شاف على الشاشة: «error code: 1016»، «Minified React error #310; visit https://react.dev/errors/310»،
 * و«upstream_unreachable». كلهم نص موجّه لمطوّر — صاحب المحل ما يقدرش يعمل بيهم حاجة، ووجوده على
 * شاشة عربية عيب في حد ذاته.
 *
 * القاعدة اللي الملف ده بيحققها: **أي نص خطأ بيوصل للشاشة يعدّي من هنا**. العربي بيفضل عربي، وأي
 * أثر تقني ملزوق في جملة عربية بيتشال (كود، رابط، اسم فنكشن، snake_case، رقم HTTP)، والنص اللي
 * كله إنجليزي أو نص مطوّرين بيتبدّل بجملة الشاشة نفسها. النص الأصلي بيتكتب في الكونسول دايمًا،
 * فصورة الشاشة لسه بتوصل للسبب.
 *
 * مفيش أي import هنا بقصد: أي ملف في البرنامج يقدر يستخدمه من غير دورة استيراد.
 */

/** نص مطوّرين بحت: React المصغّر، لينكات react.dev، رسائل المكتبات. */
const DEVELOPER_TEXT =
  /minified react error|react\.dev\/errors|https?:\/\/|invariant violation|maximum update depth|is not a function|cannot read propert|undefined is not|null is not|stack trace|unhandled|hydration failed|chunk load failed/i;

/** قطع تقنية بتلزق في آخر جملة عربية: «حدث خطأ error code: 1016» / «فشل (HTTP 502)». */
const TECH_FRAGMENTS: RegExp[] = [
  /\(?\s*error\s*code\s*[:#]?\s*\d{3,}\s*\)?/gi,
  /\(?\s*(?:http|status|statuscode|code)\s*[:#=]?\s*[45]\d{2}\s*\)?/gi,
  /\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+\b/g, // upstream_unreachable, row_level_security
  /\b(?:PGRST|ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)[A-Z0-9_]*\b/gi,
  /\b[A-Z]{2,}[_A-Z0-9]{2,}\b/g, // BT_CONNECT_FAILED
  /\b(?:TypeError|ReferenceError|RangeError|SyntaxError|DOMException|Error)\b\s*:?/g,
];

/** بادئة نوع استثناء في أول النص: «NeedsConnectionError: …». */
const NAME_PREFIX = /^[A-Za-z_$][\w$.]*(?:Error|Exception)\b\s*:?\s*/i;

const ARABIC = /[\u0600-\u06FF]/;

function rawMessage(error: unknown): string {
  if (typeof error === "string") return error;
  const e = error as { message?: unknown } | null | undefined;
  if (typeof e?.message === "string") return e.message;
  return "";
}

/**
 * نص آمن للشاشة من نص خام.
 *
 * `fallback` هي جملة الشاشة اللي بتتقال لما مفيش حاجة مفهومة تتنقل — وبتتقال بالظبط زي ما هي.
 */
export function screenText(raw: unknown, fallback: string): string {
  let text = String(raw ?? "").trim();
  if (!text) return fallback;
  if (DEVELOPER_TEXT.test(text) && !ARABIC.test(text)) {
    console.warn("[screen-text]", text);
    return fallback;
  }
  text = text.replace(NAME_PREFIX, "").trim();
  for (const re of TECH_FRAGMENTS) text = text.replace(re, " ");
  // مسافات وعلامات فاضية بعد شيل القطع: «فشل الحفظ — » تبقى «فشل الحفظ».
  text = text.replace(/\s{2,}/g, " ").replace(/[\s:،,؛;/\-–—(]+$/u, "").trim();
  if (!ARABIC.test(text)) {
    console.warn("[screen-text]", String(raw ?? "").slice(0, 300));
    return fallback;
  }
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}

/**
 * الخطأ كما يظهر للشخص اللي ماسك الموبايل.
 *
 * `fallback` مطلوبة دايمًا: مفيش حالة ترجع فيها الدالة نص فاضي، لأن الشاشة اللي بتقول «حصل خطأ»
 * من غير أي كلمة أسوأ من الشاشة اللي بتقول جملة واحدة مفهومة.
 */
export function humanError(error: unknown, fallback: string): string {
  return screenText(rawMessage(error), fallback);
}
