/**
 * Lightweight translations. Arabic text is the key: t("حفظ") returns the active
 * language's translation (from src/lib/locales/<code>.json) or the Arabic text itself.
 * Placeholders use {name}: t("فاتورة {n}", { n: "S-1" }).
 */
export type Lang = (typeof LANGUAGES)[number]["code"];

export const LANGUAGES = [
  { code: "ar", name: "العربية", locale: "ar-EG-u-nu-latn", dir: "rtl" },
  { code: "en", name: "English", locale: "en-US", dir: "ltr" },
  // The twelve locales that used to be listed here (fr, es, de, it, pt, tr, ru, fa, ur, hi, id, zh)
  // were machine translations nobody reviewed, and a user who picked one read text no one had read.
  // Mena decided on 13 December 2026: Arabic and English only, until a language is translated and
  // checked properly. Their JSON files stay in ./locales so a language can come back with one line
  // here — a device still holding an old choice falls back to Arabic quietly, with no message.
] as const;

const STORAGE_KEY = "app-lang";
const loaders = import.meta.glob<{ default: Record<string, string> }>("./locales/*.json");

let current: Lang = "ar";
let dict: Record<string, string> = {};
const listeners = new Set<() => void>();

export const isLang = (v: unknown): v is Lang => LANGUAGES.some((l) => l.code === v);
export const getLang = (): Lang => current;
export const langInfo = (code: Lang = current) => LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
export const getLocale = () => langInfo().locale;
export const getDir = () => langInfo().dir;

export function t(key: string, vars?: Record<string, string | number | null | undefined>): string {
  let s = dict[key] || key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k] ?? "") : m));
  return s;
}

function applyDocument() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = current;
  document.documentElement.dir = getDir();
}

/** Switches the language (loads its words first) and re-renders the app. */
export async function setLang(code: Lang): Promise<void> {
  if (!isLang(code)) code = "ar";
  const loader = loaders[`./locales/${code}.json`];
  const next = code === "ar" || !loader ? {} : (await loader()).default;
  dict = next;
  current = code;
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* private mode */
  }
  applyDocument();
  listeners.forEach((l) => l());
}

/** Restores the language saved on this device (call once after hydration). */
export function initLangFromDevice(): Promise<void> {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return isLang(saved) && saved !== current ? setLang(saved) : Promise.resolve(applyDocument());
}

export function subscribeLang(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
