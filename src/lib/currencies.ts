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

export function currencyName(code: string): string {
  try {
    return new Intl.DisplayNames([getLocale()], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

export function defaultCurrencySymbol(code: string): string {
  // Arabic is the only right-to-left language the app offers now (Persian and Urdu were dropped
  // with the unreviewed translations), so the Arabic symbol table is Arabic-only.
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
