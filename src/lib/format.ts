import { getLang, getLocale, t } from "./i18n";

/**
 * Formatters are built once per locale and reused. `toLocaleString` with an options object
 * constructs a new Intl formatter on every call, and that construction is the cost: measured
 * 71ms for 3,000 money calls and 255ms for 3,000 date+time pairs, against 1.2ms and 4.9ms with
 * the formatters kept. A list calls these several times per card, so the saving is the
 * difference between a lagging list and a smooth one on a phone.
 */
let moneyLocale = "";
let moneyFormatter: Intl.NumberFormat | null = null;
const dayLocale = "";
let dayFormatter: Intl.DateTimeFormat | null = null;
let timeLocale = "";
let timeFormatter: Intl.DateTimeFormat | null = null;
let longLocale = "";
let longFormatter: Intl.DateTimeFormat | null = null;

function moneyFormat(): Intl.NumberFormat {
  const locale = getLocale();
  if (!moneyFormatter || moneyLocale !== locale) {
    moneyLocale = locale;
    moneyFormatter = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  }
  return moneyFormatter;
}

/**
 * One date shape in the whole program: 14/12/2026 - day, month, year, in Cairo.
 *
 * The app used to inherit whatever order the phone's locale asked for, so the same screen showed
 * the chip «14/12/2026» and the movement line under it «2026/12/14». en-GB is the locale that
 * writes day/month/year, and the time zone is fixed so the day is the Cairo day on any phone.
 */
function dayFormat(): Intl.DateTimeFormat {
  if (!dayFormatter) {
    dayFormatter = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  }
  return dayFormatter;
}

/**
 * الوقت بتوقيت القاهرة كمان، مش بتوقيت الجهاز.
 *
 * التاريخ بيتحسب بتوقيت القاهرة (dayFormat)، والوقت كان بيتحسب بتوقيت الموبايل: سطر واحد بيجمع
 * تقويم القاهرة بساعة الجهاز، فلو ساعة الموبايل أو توقيته متزحزح السطر بيغلط. مينا شاف الساعة 12:14
 * ص سطر مكتوب فيه «16/12/2026 12:13 م» — وقت لسه مجاش. التاريخ والوقت لازم يكونوا بتوقيت واحد.
 */
function timeFormat(): Intl.DateTimeFormat {
  const locale = getLocale();
  if (!timeFormatter || timeLocale !== locale) {
    timeLocale = locale;
    timeFormatter = new Intl.DateTimeFormat(locale, {
      timeZone: "Africa/Cairo",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return timeFormatter;
}

/**
 * The app shows numbers in Latin digits everywhere: inputs, cells, totals, reports, the
 * printed invoice and the PDF. Arabic words and month names stay Arabic; only the digits
 * change. The Arabic locale asks for Latin digits (`ar-EG-u-nu-latn`); this is the second
 * guard for anything formatted with a locale that still answers in Arabic-Indic digits.
 */
export function latinDigits(s: string): string {
  return String(s)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\u066c/g, ",")
    .replace(/\u066b/g, ".");
}

/**
 * عدد بالعربي: «صنف» للواحد وفوق العشرة، «صنفين» للاتنين، و«أصناف» للتلاتة للعشرة.
 *
 * «6 صنف · 1 فاتورة · 7 ملاحظة» في فحص الأرصدة كانت جمع غلط (٢٣ ديسمبر ٢٠٢٦).
 *
 * **الرقم قبل المثنّى كان بيطلع مرتين** (٢٧ ديسمبر ٢٠٢٦، مراجعة بناء ٧: «2 فاتورتين بيع» على شاشة
 * التقارير). المثنّى في العربي **هو** الاتنين، فما بيلزمهوش رقم قبله: «فاتورتين بيع» مش «2 فاتورتين
 * بيع». ونفس القاعدة على آخر رقمين: ١٠٣ بياخد جمع الكثرة («103 فواتير»)، و١١ و١٠٠ بياخدوا المفرد
 * («11 فاتورة»، «100 فاتورة»).
 */
export function arabicCount(n: number, one: string, two: string, many: string): string {
  const c = Math.abs(Math.trunc(n));
  /**
   * **الإنجليزي مالوش مثنّى** (٣٠ ديسمبر ٢٠٢٦، مع فتح اللغة): الكلمة بتتاخد من القاموس بنفس
   * مفاتيح العربي، وإلا الكلمة العربية كانت بتطلع جوه جملة إنجليزية («3 أصناف»). 1 ⇒ المفرد،
   * وأي عدد تاني ⇒ الجمع، وأول حرف بيتصغّر عشان الجملة تفضل ماشية.
   */
  if (getLang() === "en") {
    let word = t(c === 1 ? one : many);
    // «1 days» ← «day»: كلمة واحدة بس بتتشال منها الـs؛ العبارات المركّبة بتتساب زي ما هي.
    if (c === 1 && !word.includes(" ") && word.endsWith("s")) word = word.slice(0, -1);
    return `${c} ${word.charAt(0).toLowerCase()}${word.slice(1)}`;
  }
  // المثنّى نفسه معناه اتنين: الرقم قبله بيتقرأ «٢ اتنين».
  if (c === 2) return two;
  // القاعدة بتتحكم بآخر رقمين: ٣–١٠ جمع كثرة، والباقي مفرد.
  const lastTwo = c % 100;
  if (lastTwo >= 3 && lastTwo <= 10) return `${c} ${many}`;
  return `${c} ${one}`;
}

export function formatMoney(n: number | string | null | undefined): string {
  // القيمة اللي بتقرّب لصفر بتتطبع «صفر»، مش «‑0»: Intl بترجّع "-0" لأي سالب بين −٠٫٠٠٥ و٠،
  // وده كان بيطلع على الشاشة وعلى الورق في فروق التكلفة وربح السطر بعد توزيع الخصم.
  const v = Number(n) || 0;
  // **«-0» مش رقم** (٢٣ ديسمبر ٢٠٢٦): أي قيمة بتقرّب لصفر بتتطبع «0»، بالسالب أو من غيره.
  const out = latinDigits(moneyFormat().format(Math.abs(v) < 0.005 ? 0 : v));
  return out === "-0" ? "0" : out;
}

/**
 * A quantity, not money: 15 كرتونة, 3 قطع. Same digits as money, but it never takes a currency -
 * a number that counts boxes is not pounds. Screens say which one they mean by which they call.
 */
/** نسبة مئوية بخانة عشرية واحدة، ومن غير «‑0.0»: أي قيمة بتقرّب لصفر بتتكتب 0.0. */
export function formatPct(p: number): string {
  const v = Number(p) || 0;
  return (Math.abs(v) < 0.05 ? 0 : v).toFixed(1);
}

export function formatQty(n: number | string | null | undefined): string {
  return formatMoney(n);
}

export function formatDate(iso: string): string {
  // **الفاضي مش ١٩٧٠**: `new Date(null)` = لحظة الصفر، فتاريخ مش موجود كان بيتطبع «01/01/1970»
  // على السطر بدل ما يبان إنه مش موجود.
  if (!iso) return "";
  // القيمة اللي مش تاريخ بترجع فاضية، مش استثناء: `Intl.format` بيرمي `RangeError` على
  // `Invalid Date`، فسطر واحد بتاريخ ناقص (فاتورة اتشالت، تاريخ مش مكتوب) كان بيقفل الشاشة كلها
  // بشاشة خطأ إنجليزي. شاشة «استعلام سعر الشراء» بتبعت `?? ""` لما الفاتورة مش موجودة (١٩ ديسمبر ٢٠٢٦).
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return latinDigits(dayFormat().format(d));
}

/**
 * تاريخ بالشهر بالاسم: «5 ديسمبر 2027». بيتستخدم في الشاشات اللي التاريخ فيها بيتقري مرة واحدة
 * بالعين (زي تاريخ انتهاء التفعيل) — الأرقام لوحدها في سطر عربي بتتلخبط في اتجاهها، والشهر بالاسم
 * بيشيل أي لبس بين اليوم والشهر.
 */
export function formatDateLong(iso: string): string {
  if (!iso) return "";
  const locale = getLocale();
  if (!longFormatter || longLocale !== locale) {
    longLocale = locale;
    longFormatter = new Intl.DateTimeFormat(locale, {
      // نفس القاعدة: التاريخ بيتقري بتوقيت القاهرة. من غيرها `formatDateLong` كانت بتطبع يوم
      // الموبايل، ومفتاح يوم (YYYY-MM-DD) بيتقري UTC فنزّل يوم كامل على موبايل غرب جرينتش:
      // «اتفعّلت النسخة المدفوعة لحد 4 ديسمبر» بدل 5 (١٩ ديسمبر ٢٠٢٦).
      timeZone: "Africa/Cairo",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return latinDigits(longFormatter.format(d));
}

/**
 * شهر بالاسم: «ديسمبر 2026». بياخد مفتاح الشهر (YYYY-MM) أو أي لحظة.
 *
 * خانات الشهر كانت بترسم «2026/12» بنفسها في المكوّن، والحارس `date-one-shape` بيمنع أي تنسيق
 * تاريخ برة الملف ده — عشان كل تواريخ البرنامج تفضل بتوقيت القاهرة وبنفس الشكل (٢٣ ديسمبر ٢٠٢٦).
 */
export function formatMonth(key: string): string {
  if (!key) return "";
  const m = /^(\d{4})-(\d{1,2})$/.exec(key);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date(key);
  if (Number.isNaN(d.getTime())) return "";
  return latinDigits(
    new Intl.DateTimeFormat(getLocale(), { month: "long", year: "numeric" }).format(d),
  );
}

/**
 * مفتاح يوم (YYYY-MM-DD) زي ما البرنامج بيكتب التاريخ: «2026-12-18» → «18/12/2026».
 *
 * المفتاح ده اسم يوم، مش لحظة. `new Date("2026-12-18T00:00:00")` بيتقري بتوقيت الموبايل، فموبايل
 * بتوقيت شرق القاهرة (أو غربها) بيطبع يوم تاني — تقرير الأرباح كان بيكتب الفترة «من 17/12» وهي
 * بتبدأ 18/12 (١٩ ديسمبر ٢٠٢٦). الضهر UTC بيسيب المفتاح جوّه يومه القاهري على أي موبايل.
 */
export function formatDayKey(day: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? formatDate(`${day}T12:00:00Z`) : formatDate(day);
}

export function formatDateTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return latinDigits(`${dayFormat().format(d)} ${timeFormat().format(d)}`);
}

/** الوقت بتوقيت القاهرة وحده: «2:14 م». للقوايم اللي يومها معروف من السطر نفسه. */
export function formatTime(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return latinDigits(timeFormat().format(d));
}

/** هل التاريخ ده يوم موجود فعلاً؟ «2026-02-31» و«2026-13-45» شكلهم تاريخ ومش يوم. */
export function isRealDay(day: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // `Date` بتدوّر ٣١ فبراير لـ٣ مارس، فبنقارن اللي رجع باللي اتكتب.
  const probe = new Date(Date.UTC(y, mo - 1, d, 12));
  return probe.getUTCFullYear() === y && probe.getUTCMonth() === mo - 1 && probe.getUTCDate() === d;
}

/** Rounds money/quantities to 2 decimals and avoids float noise (0.1*3 -> 0.3). */
export function round2(n: number): number {
  // نفس قاعدة round() في Postgres: النصف بيبعد عن الصفر، على الموجب والسالب. `Math.round` لوحدها
  // بتقرّب ناحية +∞، فـ-1.005 كانت بتطلع -1.00 والسيرفر بيقول -1.01 — قرش في كل سند صرف ومرتجع.
  const v = Number(n) || 0;
  const sign = v < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(v) + Number.EPSILON) * 100)) / 100;
}

/**
 * Accepts Arabic-Indic or Latin digits and returns a number (0 when empty/invalid).
 * "1,500" and "1٬500" are 1500 (thousands separator); "12,5" and "12.5" and "١٢٫٥" are 12.5.
 */
export function parseNumber(text: string): number {
  let v = String(text ?? "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    // الفاصلة العربية (٬) فاصلة آلاف — **بتتشال**، مش بتتحوّل لفاصلة عادية. التحويل كان بيخلّي
    // «٬٥٠٠» و«٬1٬500» يتقرّوا كسور (٠٫٥ و٠٫١٥) بدل أرقام صحيحة.
    .replace(/٬/g, "")
    .replace(/٫/g, ".")
    .replace(/\s/g, "");
  // فاصلة في الطرف (من لزق مستند أو مسافة) مش فاصلة آلاف.
  v = v.replace(/^,+|,+$/g, "");
  // **الإشارة بتتشال قبل اختبار فاصلة الآلاف**: `-1,500` كان بيفشل الاختبار فالفاصلة بتتحوّل نقطة
  // عشرية → **−1.5** بدل −1500، ونفس الدالة شغالة في كل خانة فلوس في البرنامج (`NumberField`).
  // رصيد افتتاحي سالب −1500 كان بيتسجل −1.5 = فرق ١,٤٩٨٫٥٠ ج على حساب العميل (١٨ ديسمبر ٢٠٢٦).
  // الأقواس كمان: `(1,500)` = −1500.
  const paren = /^\(.*\)$/.test(v);
  const neg = /^-/.test(v) || paren;
  v = v.replace(/^-/, "").replace(/^\((.*)\)$/, "$1");
  const dots = (v.match(/\./g) ?? []).length;
  const commas = (v.match(/,/g) ?? []).length;
  if (dots > 0 && commas > 0) {
    // الفاصلين مع بعض: **الأخير** هو العشري والتاني آلاف — «1.500,50» = 1500.50 و«1,500.50» = 1500.50
    v =
      v.lastIndexOf(",") > v.lastIndexOf(".")
        ? v.replace(/\./g, "").replace(/,/g, ".")
        : v.replace(/,/g, "");
  } else if (dots > 1) {
    // نقطتين أو أكتر = فواصل آلاف: «1.234.567» كانت بتتقري ١٫٢٣ (رصيد مليون يدخل جنيه).
    v = v.replace(/\./g, "");
  } else if (commas > 0 && dots === 0) {
    // فاصلة واحدة: بعدها ٣ خانات أو أكتر = آلاف («1,5000» = 15000)، وأقل من كده عشري («1,5»).
    const after = v.slice(v.lastIndexOf(",") + 1);
    v = after.length >= 3 ? v.replace(/,/g, "") : v.replace(/,/g, ".");
  } else if (dots === 0 && commas === 0) {
    // مفيش فواصل
  }
  v = v.replace(/[^\d.]/g, "");
  const parts = v.split(".");
  if (parts.length > 2) v = parts[0] + "." + parts.slice(1).join("");
  const n = Number(v) || 0;
  return neg ? -n : n;
}

/**
 * The invoice number the way it is read out loud: the digits alone. The database writes a type
 * prefix on every number (CS-10615, CR-10616, PU-00042), and the owner wants the number itself.
 * Nothing else reads this prefix - the type comes from invoice_type - so the digits are the number,
 * and existing invoices keep theirs.
 */
export function invoiceNo(number: string | number | null | undefined): string {
  if (number === null || number === undefined) return "";
  const text = String(number).trim();
  if (!text) return "";
  /**
   * **الرقم كامل، بالبادئة** (٢٨ ديسمبر ٢٠٢٦، بوابة ١٦٨٣٥afc: «فاتورة آجل رقم: 16709» على ورق
   * فاتورة تخزينها `L-CR-16709`).
   *
   * الدالة كانت بترجّع آخر جزء بعد الشرطة — «١٦٧٠٩» — وده كان بيخلي **فاتورة آجل وسند قبض بنفس
   * الرقم** يطبعوا ويبانوا نفس الحاجة، مع إن العدّاد مشترك بالقصد والبادئة هي اللي بتفرّق بينهم.
   * الرقم المخزّن هو الرقم اللي على الورق وفي القايمة وفي الكشف: أي مكان بيستدعي الدالة دي بياخده
   * كامل. (الورق في `share.ts` بقى بيطبع الرقم المخزّن من `d91ed4c8`، وده بيسدّ باقي الشاشات.)
   */
  return text;
}

/**
 * The currency a money line ends with.
 *
 * A shop whose settings have no currency yet printed «0 undefined» on the custody screen - a word
 * in the place of the unit of money. A money figure with no unit reads as incomplete in an
 * accounting program, so a shop that has not picked one shows the Egyptian pound: the program is
 * Egyptian, and «1,500» on its own is what Mena called «ده إيه ده».
 */
export const DEFAULT_CURRENCY = "ج.م";

export function currencyOf(settings: { currency?: string | null } | null | undefined): string {
  return String(settings?.currency ?? "").trim() || DEFAULT_CURRENCY;
}

/** «1,500 ج.م» - the amount with its unit, never «1,500 undefined». */
export function moneyWithCurrency(
  amount: number | string | null | undefined,
  settings: { currency?: string | null } | null | undefined,
): string {
  const cur = currencyOf(settings);
  const money = formatMoney(amount);
  return cur ? `${money} ${cur}` : money;
}
