import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * English is a language a user can pick, so every string the app can show needs one.
 *
 * Two rules, both enforced here:
 *  - a string in the code is either translated in `en.json` or listed in `en-missing.json` (the
 *    backlog), and nothing may be in both. The backlog only shrinks: a new string has to arrive with
 *    its English, not on the list.
 *  - every key in `en.json` is used somewhere: a translation nobody shows is dead weight.
 */
const ROOT = resolve(process.cwd(), "src");
const EN = JSON.parse(readFileSync(resolve(ROOT, "lib/locales/en.json"), "utf8")) as Record<string, string>;
const BACKLOG = JSON.parse(readFileSync(resolve(ROOT, "lib/locales/en-missing.json"), "utf8")) as string[];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    if (!/\.(ts|tsx)$/.test(name) || /\.test\.(ts|tsx)$/.test(name) || name === "i18n.ts") return [];
    return [full];
  });
}

/** Every Arabic string the screens can ask for: t("…") and t('…'). */
export function usedStrings(): Set<string> {
  const used = new Set<string>();
  for (const file of walk(ROOT)) {
    if (file.includes("/locales/")) continue;
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/\bt\(\s*"([^"\\]*(?:\\.[^"\\]*)*)"/g)) used.add(m[1] ?? "");
    for (const m of src.matchAll(/\bt\(\s*'([^'\\]*(?:\\.[^'\\]*)*)'/g)) used.add(m[1] ?? "");
  }
  return used;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");

describe("the English the app can show", () => {
  const used = usedStrings();

  it("covers every string, or has it on the shrinking backlog", () => {
    const untranslated = [...used].filter((k) => !(k in EN) && !BACKLOG.includes(k));
    expect(untranslated.slice(0, 10)).toEqual([]);
  });

  it("does not list a translated string on the backlog as well", () => {
    const both = BACKLOG.filter((k) => k in EN);
    expect(both.slice(0, 10)).toEqual([]);
  });

  it("carries no translation the code never asks for", () => {
    const dead = Object.keys(EN).filter((k) => !used.has(k));
    expect(dead.slice(0, 10)).toEqual([]);
  });

  it("keeps every placeholder in the English line", () => {
    const broken = Object.entries(EN).filter(([ar, en]) => placeholders(ar) !== placeholders(en)).map(([ar]) => ar);
    expect(broken.slice(0, 10)).toEqual([]);
  });

  it("has no empty translation", () => {
    const empty = Object.entries(EN).filter(([, en]) => !String(en).trim()).map(([ar]) => ar);
    expect(empty.slice(0, 10)).toEqual([]);
  });
});
