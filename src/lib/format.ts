import { getLocale } from "./i18n";

export function formatMoney(n: number | string | null | undefined): string {
  const num = Number(n) || 0;
  return num.toLocaleString(getLocale(), { maximumFractionDigits: 2 });
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString(getLocale(), { year: "numeric", month: "2-digit", day: "2-digit" });
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return `${d.toLocaleDateString(getLocale(), { year: "numeric", month: "2-digit", day: "2-digit" })} ${d.toLocaleTimeString(getLocale(), { hour: "2-digit", minute: "2-digit" })}`;
}

/** Rounds money/quantities to 2 decimals and avoids float noise (0.1*3 -> 0.3). */
export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

/**
 * Accepts Arabic-Indic or Latin digits and returns a number (0 when empty/invalid).
 * "1,500" and "1٬500" are 1500 (thousands separator); "12,5" and "12.5" and "١٢٫٥" are 12.5.
 */
export function parseNumber(text: string): number {
  let v = String(text ?? "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/٬/g, ",")
    .replace(/٫/g, ".")
    .replace(/\s/g, "");
  const neg = /^-/.test(v);
  if (v.includes(".")) {
    // a dot is the decimal point; commas are thousands separators
    v = v.replace(/,/g, "");
  } else if (/^\d{1,3}(,\d{3})+$/.test(v)) {
    v = v.replace(/,/g, "");
  } else {
    v = v.replace(/,/g, ".");
  }
  v = v.replace(/[^\d.]/g, "");
  const parts = v.split(".");
  if (parts.length > 2) v = parts[0] + "." + parts.slice(1).join("");
  const n = Number(v) || 0;
  return neg ? -n : n;
}
