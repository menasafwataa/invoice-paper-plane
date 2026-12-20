import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

/**
 * Every day in the app is the Cairo day (Mena's rule: the program runs on Egypt's clock, not the
 * phone's). `dayKey` builds the day of whatever timezone the device happens to be in, so a phone set
 * to another timezone dates a new invoice - and checks its quantity promotions - on the wrong day.
 *
 * Each of these was a real defect found in the audit: the printed invoice and statement, five
 * filters, the cheque day, the search index, the invoice date, and (from PR #386) the order screen.
 */
const ROOT = resolve(process.cwd(), "src");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    if (!/\.(ts|tsx)$/.test(name) || /\.test\.(ts|tsx)$/.test(name)) return [];
    return [full];
  });
}

describe("days come from Cairo, never from the device clock", () => {
  it("has no device-local day left in the app", () => {
    const offenders = walk(ROOT).filter((f) => /dayKey\(new Date\(\)\)/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });

  it("never builds a day out of a UTC timestamp", () => {
    // `new Date().toISOString().slice(0, 10)` is still yesterday for anyone in Cairo between
    // midnight and 2 AM - the exact bug the printed paper had.
    // cairo-time.ts is the helper itself: its day arithmetic works on UTC noon on purpose.
    const offenders = walk(ROOT)
      .filter((f) => !f.endsWith("lib/cairo-time.ts"))
      .filter((f) => /\.toISOString\(\)\.slice\(0,\s*10\)/.test(readFileSync(f, "utf8")));
    expect(offenders.map((f) => f.slice(ROOT.length + 1))).toEqual([]);
  });

  it("starts a screen's date state on the Cairo day", () => {
    // Any screen that opens with a date already filled in from the clock must take that day from
    // Cairo. The order screen took it from the phone's calendar until PR #386 was fixed.
    const offenders = walk(ROOT)
      .filter((f) => /useState\(\(\) => (?!cairoDay|localDay|cairoStamp)[A-Za-z_$][\w$.]*\(new Date\(\)/.test(readFileSync(f, "utf8")))
      .map((f) => f.slice(ROOT.length + 1));
    expect(offenders).toEqual([]);
  });

  it("dates a new invoice on the Cairo day", () => {
    // The invoice screen filled its date from the phone's clock, so an invoice written after
    // midnight in Cairo could be dated yesterday.
    const src = readFileSync(resolve(ROOT, "routes/_authenticated/new-invoice.tsx"), "utf8");
    expect(src).toMatch(/const today = cairoDay\(new Date\(\)\);/);
  });

  it("asks «who did I see today» in Cairo", () => {
    const src = readFileSync(resolve(ROOT, "lib/visits.ts"), "utf8");
    expect(src).toContain("export function isSameCairoDay");
    expect(stripComments(src)).not.toContain("getFullYear() === now.getFullYear()");
  });
});
