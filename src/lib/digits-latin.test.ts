import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One shape for digits: every number a person reads in this app is Latin (1,500 / 2026/12/14), the
 * same as the amounts and dates the app calculates. Text that spelled its numbers ١، ٢، ٣ read as a
 * different app on the same screen.
 *
 * The exceptions are the code that must understand Arabic-Indic digits when the user types them -
 * the parsers and the validators - plus one printer test page that deliberately prints both sets.
 */
const ALLOWED: Record<string, string> = {
  "src/lib/format.ts": "the parser that turns typed ٠-٩ into 0-9",
  "src/lib/license.ts": "the same parser for activation codes",
  "src/lib/voice-order.ts": "the same parser for a spoken amount",
  "src/lib/sheet/plan.ts": "the import validator accepts both digit sets",
  "src/routes/_authenticated/price-lists.tsx": "the price field accepts both digit sets",
  "src/lib/print-doc.ts": "the printer test page prints both sets on purpose",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

/** Lines that are only a comment cannot reach a screen. */
function codeLines(text: string): Array<{ line: string; at: number }> {
  // Blocks of comments (including JSX {/* … */}) are blanked first, keeping the line count.
  const blanked = text
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return blanked
    .split("\n")
    .map((line, i) => ({ line, at: i + 1 }))
    // `//` و`*` تعليقات JS، و`--` تعليق SQL جوه نص الاستعلام (٢٠ ديسمبر ٢٠٢٦: تعليق `--` في
    // `local-db.ts` كان بيكتب «٢٠ ديسمبر» و«٣٠٨ مللي» فوقّع الحارس، والكود سليم). ولا واحد منهم
    // بيوصل لشاشة حد، فالحارس بيقرا الكود مش الشروح.
    .filter(({ line }) => !/^\s*(\/\/|\*|\/\*|--)/.test(line));
}

describe("the digits a person reads", () => {
  it("are Latin everywhere except the parsers and the printer test page", () => {
    const offenders: string[] = [];
    for (const file of walk("src")) {
      if (ALLOWED[file]) continue;
      for (const { line, at } of codeLines(readFileSync(file, "utf8"))) {
        if (/[\u0660-\u0669]/.test(line)) offenders.push(`${file}:${at}: ${line.trim().slice(0, 60)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("a money box opens empty", () => {
  it("never hints with a bare 0 that looks like a real value", () => {
    // Mena, twice: "الـ placeholder اللي هو «0» بيبان بالظبط زي القيمة الحقيقية" - so every money
    // field hints with words, not with a number that could be mistaken for the amount already there.
    const offenders: string[] = [];
    for (const file of walk("src")) {
      for (const { line, at } of codeLines(readFileSync(file, "utf8"))) {
        if (/placeholder=\{?["']0["']/.test(line)) offenders.push(`${file}:${at}: ${line.trim().slice(0, 60)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe("the digits a person reads", () => {
  it("are never asked for in Arabic-Indic digits", () => {
    // `toLocaleString("ar-EG")` answers ٠١٢٣. The settings screen printed the last-sync time that way,
    // in Arabic digits, on a screen where every other date and amount is Latin (19 December 2026).
    // Any locale used for formatting must ask for Latin digits: `ar-EG-u-nu-latn`.
    const offenders: string[] = [];
    for (const file of walk("src")) {
      for (const { line, at } of codeLines(readFileSync(file, "utf8"))) {
        if (/toLocale(?:Date|Time)?String\(\s*"ar-EG"(?!-u-nu-latn)/.test(line)) offenders.push(`${file}:${at}: ${line.trim().slice(0, 60)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
