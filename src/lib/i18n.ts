/**
 * Lightweight translations. Arabic text is the key: t("حفظ") returns the active
 * language's translation (from src/lib/locales/<code>.json) or the Arabic text itself.
 * Placeholders use {name}: t("فاتورة {n}", { n: "S-1" }).
 */
export type Lang = (typeof LANGUAGES)[number]["code"];

/**
 * اللغات المعروضة في القايمة.
 *
 * الأربعتاشر لغة اللي كانت هنا كانت متغطية بنسبة ١٤٪ بس: المستخدم يختار English أو Français
 * ويلاقي ٨٦٪ من الشاشة عربي. القرار (مينا، ١٨ ديسمبر ٢٠٢٦): القايمة تقتصر على اللي متغطي،
 * والإنجليزي يرجع لما ترجمته توصل ١٠٠٪. ملفات الترجمة التانية سايبينها مكانها — ترجع بسطر واحد
 * هنا لما تتم.
 */
export const LANGUAGES = [
  { code: "ar", name: "العربية", locale: "ar-EG-u-nu-latn", dir: "rtl" },
  { code: "en", name: "English", locale: "en-US", dir: "ltr" },
] as const;

/**
 * اللغات اللي تتاخد من القايمة.
 *
 * «English» كانت معروضة والترجمة ناقصة **٧٢ مفتاح** (رسائل التذكير، تحذيرات الاستيراد، رسائل
 * النسخة الاحتياطية) — فشاشة إنجليزية فيها نص عربي في النص (مراجعة ١٨ ديسمبر ٢٠٢٦). القرار
 * (مينا): القايمة تقتصر على اللي متغطي، والإنجليزي يرجع بسطر واحد هنا لما `en.json` يكمل.
 */
export const SELECTABLE_LANGUAGES = LANGUAGES.filter((l) => l.code === "ar");

const STORAGE_KEY = "app-lang";
const loaders = import.meta.glob<{ default: Record<string, string> }>("./locales/*.json");

let current: Lang = "ar";
let dict: Record<string, string> = {};
const listeners = new Set<() => void>();

export const isLang = (v: unknown): v is Lang => LANGUAGES.some((l) => l.code === v);
/**
 * اللغة اللي القايمة بتسمح بيها. `isLang` بتقبل كل اللغات المترجَمة، وكانت بتخلي «en» المحفوظة من
 * قبل تقييد القايمة تفضل شغالة: `getDir()` ترجع ltr وكل ورقة تتطبع مقلوبة (١٨ ديسمبر ٢٠٢٦).
 */
const isSelectable = (v: unknown): v is Lang => SELECTABLE_LANGUAGES.some((l) => l.code === v);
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
  if (!isSelectable(code)) code = "ar";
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
  // لغة اتحفظت على الجهاز وبقت مش في القايمة (فرنساوي مثلاً): تتشال، والبرنامج يفتح عربي —
  // بدل ما يفضل معلّق على لغة مش موجودة.
  if (saved && !isSelectable(saved)) {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* private mode */
    }
    return Promise.resolve(applyDocument());
  }
  return isSelectable(saved) && saved !== current ? setLang(saved) : Promise.resolve(applyDocument());
}

export function subscribeLang(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
