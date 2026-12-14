import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A money line ends with the shop's currency, or with nothing at all - never with the word
 * «undefined». Reading `settings.currency` straight into a screen printed «0 undefined» on the
 * custody card when the settings row had no currency, and there were 55 places doing it the same
 * way. Screens go through currencyOf() / moneyWithCurrency() from src/lib/format.ts, which turn a
 * missing currency into an empty string.
 *
 * The settings screen itself is the one exception: that is where the currency is typed.
 */
const ALLOWED = new Set(["src/routes/_authenticated/settings.tsx"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

describe("a money line never says undefined", () => {
  it("screens read the currency through currencyOf/moneyWithCurrency, not off settings", () => {
    const offenders: string[] = [];
    for (const file of [...walk("src/routes"), ...walk("src/components")]) {
      if (ALLOWED.has(file)) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (/\bsettings\??\.currency\b/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) {
          offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 70)}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
