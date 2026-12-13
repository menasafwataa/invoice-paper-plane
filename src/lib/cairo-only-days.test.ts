import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every day in the app is the Cairo day (Mena's rule: the program runs on Egypt's clock, not the
 * phone's). `dayKey` builds the day of whatever timezone the device happens to be in, so a phone set
 * to another timezone dates a new invoice - and checks its quantity promotions - on the wrong day.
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

  it("dates a new invoice on the Cairo day", () => {
    const src = readFileSync(resolve(ROOT, "routes/_authenticated/new-invoice.tsx"), "utf8");
    expect(src).toMatch(/const today = cairoDay\(new Date\(\)\);/);
  });
});
