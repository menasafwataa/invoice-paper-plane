import { getLang, getLocale } from "./i18n";

/** Arabic symbols customary in Arab markets; other currencies use the browser's own symbol. */
const ARABIC_SYMBOLS: Record<string, string> = {
  EGP: "ج.م", SAR: "ر.س", AED: "د.إ", KWD: "د.ك", QAR: "ر.ق", BHD: "د.ب", OMR: "ر.ع", JOD: "د.أ",
  IQD: "د.ع", SYP: "ل.س", LBP: "ل.ل", LYD: "د.ل", TND: "د.ت", DZD: "د.ج", MAD: "د.م", SDG: "ج.س", YER: "ر.ي",
  MRU: "أ.م", SOS: "ش.ص", USD: "$", EUR: "€",
};

export const CURRENCY_CODES = [
  "EGP", "SAR", "AED", "KWD", "QAR", "BHD", "OMR", "JOD", "IQD", "SYP", "LBP", "LYD", "TND", "DZD", "MAD", "SDG", "YER", "MRU", "SOS",
  "USD", "EUR", "GBP", "CHF", "TRY", "IRR", "PKR", "INR", "BDT", "IDR", "MYR", "CNY", "JPY", "KRW", "RUB", "UAH",
  "CAD", "AUD", "NZD", "BRL", "MXN", "ARS", "COP", "CLP", "NGN", "KES", "ETB", "GHS", "ZAR", "XOF", "XAF",
] as const;

/**
 * كود العملة من رمزها المحفوظ.
 *
 * حسابات قديمة عندها الرمز «ج.م» من غير كود، فقايمة «نوع العملة» كانت تفضل فاضية («اختار العملة»)
 * والرمز متسجل جنبها — تناقض بيوهم المستخدم إنه مختارش (٢٣ ديسمبر ٢٠٢٦).
 */
export function codeForSymbol(symbol: string): string {
  // **المقارنة بتهرب من النقط والمسافات** (١٩٦، ٢٣ ديسمبر ٢٠٢٦): الإعدادات بتخزّن الرمز اللي
  // المستخدم كتبه، و«ج.م.» أو «ج. م» مش «ج.م» بالحرف — فحقل العملة في الإعدادات كان بيفضل فاضي
  // («اختار العملة») والبرنامج كله شغال بالجنيه.
  const norm = (v: string) => String(v ?? "").replace(/[.\s\u200f\u200e]/g, "").trim();
  const want = norm(symbol);
  if (!want) return "";
  const hit = CURRENCY_CODES.find((c) => norm(defaultCurrencySymbol(c)) === want);
  return hit ?? "";
}

export function currencyName(code: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function defaultCurrencySymbol(code: string): string {
  // اللغات بقت عربي وإنجليزي بس (0014)، فالسؤال هو: عربي؟
  const rtl = getLang() === "ar";
  if (rtl && ARABIC_SYMBOLS[code]) return ARABIC_SYMBOLS[code];
  try {
    const part = new Intl.NumberFormat(getLocale(), { style: "currency", currency: code, currencyDisplay: "narrowSymbol" })
      .formatToParts(0)
      .find((p) => p.type === "currency");
    return part?.value ?? code;
  } catch {
    return code;
  }
}
