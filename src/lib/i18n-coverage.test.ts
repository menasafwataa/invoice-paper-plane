import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LANGUAGES, SELECTABLE_LANGUAGES } from "./i18n";

/**
 * حارس الترجمة (٣٠ ديسمبر ٢٠٢٦).
 *
 * الإنجليزي كان مقفول من القايمة (١٨ ديسمبر) لأن `en.json` كان ناقص مفاتيح، والناقص بيطلع عربي
 * جوه شاشة إنجليزية. الاختبار ده بيفشل لو أي `t("...")` في الكود مالوش ترجمة إنجليزية، أو لو
 * الترجمة فاضية، أو لو الـplaceholders اتغيّرت — يعني مفتاح جديد مايعدّيش من غير ترجمة.
 */

const SRC = "src";
const LOCALES = "src/lib/locales";

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

/** يفكّ escapes الشكل النصّي في الكود، فالمفتاح يطلع زي ما `t` بتقراه. */
function unescapeLiteral(literal: string): string {
  const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r", "0": "\0" };
  return literal
    .slice(1, -1)
    .replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_all, esc: string) =>
      esc.length === 5 ? String.fromCharCode(parseInt(esc.slice(1), 16)) : (escapes[esc] ?? esc),
    );
}

/** أول وسيط نصّي لنداء `t(...)` — نفس الشكل اللي `t` بتقراه كمفتاح. */
function keysInSource(): Map<string, string[]> {
  const call = /(?<![\w.$])t\(\s*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')/g;
  const keys = new Map<string, string[]>();
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(call)) {
      const literal = match[1];
      if (!literal) continue;
      const key = unescapeLiteral(literal);
      const seen = keys.get(key);
      if (seen) seen.push(file);
      else keys.set(key, [file]);
    }
  }
  return keys;
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

/** النصوص اللي فيها حروف عربي مقصودة في الترجمة الإنجليزية (بادئة أرقام الفواتير المستوردة، واسم اللغة بخطها). */
const ARABIC_ALLOWED_IN_ENGLISH = [
  "أرقام الفواتير المستوردة تبدأ بـ ق- وبعدها ترقيم فواتيرك الجديدة يكمل بعد آخر رقم مستورد.",
  "فارسی",
];

describe("تغطية الترجمة الإنجليزية", () => {
  const en = JSON.parse(readFileSync(join(LOCALES, "en.json"), "utf8")) as Record<string, string>;
  const used = keysInSource();

  it("كل نص ظاهر في الكود له ترجمة إنجليزية مش فاضية", () => {
    const missing = [...used.entries()]
      .filter(([key]) => !String(en[key] ?? "").trim())
      .map(([key, files]) => `${key} — ${files[0]}`);
    expect(missing).toEqual([]);
  });

  it("كلمات العدد في arabicCount كلها في القاموس (مفيش كلمة عربية جوه جملة إنجليزية)", () => {
    const call = /arabicCount\(\s*[^,]+,\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*"([^"]*)"/g;
    const missing: string[] = [];
    for (const file of sourceFiles(SRC)) {
      for (const match of readFileSync(file, "utf8").matchAll(call)) {
        for (const word of match.slice(1)) {
          if (!String(en[word] ?? "").trim()) missing.push(`${word} — ${file}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("الـplaceholders زي ما هي بين العربي والإنجليزي", () => {
    const broken = Object.entries(en)
      .filter(
        ([key, value]) => placeholders(key).join(",") !== placeholders(String(value)).join(","),
      )
      .map(([key]) => key);
    expect(broken).toEqual([]);
  });

  it("مفيش نص عربي بيسرّب في الشاشة الإنجليزية", () => {
    const arabic = /[\u0600-\u06FF]/;
    const leaking = Object.entries(en)
      .filter(
        ([key, value]) => arabic.test(String(value)) && !ARABIC_ALLOWED_IN_ENGLISH.includes(key),
      )
      .map(([key]) => key);
    expect(leaking).toEqual([]);
  });

  it("الإنجليزي في القايمة، والعربي أول واحد وافتراضي", () => {
    const codes = SELECTABLE_LANGUAGES.map((l) => l.code);
    expect(codes).toContain("en");
    expect(codes[0]).toBe("ar");
    for (const language of SELECTABLE_LANGUAGES) {
      if (language.code === "ar") continue;
      const file = join(LOCALES, `${language.code}.json`);
      expect(Object.keys(JSON.parse(readFileSync(file, "utf8")) as object).length).toBeGreaterThan(
        0,
      );
    }
  });

  it("كل لغة في LANGUAGES ليها اتجاه ولوكال صالحين", () => {
    for (const language of LANGUAGES) {
      expect(["rtl", "ltr"]).toContain(language.dir);
      expect(language.locale.length).toBeGreaterThan(1);
    }
    expect(LANGUAGES.find((l) => l.code === "en")?.dir).toBe("ltr");
    expect(LANGUAGES.find((l) => l.code === "ar")?.dir).toBe("rtl");
  });
});
