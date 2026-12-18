import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { formatDate, formatDateTime } from "./format";

/**
 * One date shape in the program: 14/12/2026. The custody screen showed the chip «14/12/2026» and,
 * right under it, a movement line «2026/12/14» - two orders on one screen reads as a bug.
 *
 * Screens use formatDate / formatDateTime. A screen that builds its own date with
 * toLocaleDateString is how the second order got in.
 */
const ALLOWED = new Set([
  // Month names on purpose: «ديسمبر 2026» is a period label, not a date.
  "src/components/app/PeriodPicker.tsx",
  // A data-day attribute for the shadcn calendar, never text a person reads.
  "src/components/ui/calendar.tsx",
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

describe("dates", () => {
  it("are day/month/year, in Cairo, whoever the phone belongs to", () => {
    expect(formatDate("2026-12-14T22:30:00Z")).toBe("15/12/2026"); // 00:30 in Cairo
    expect(formatDateTime("2026-12-14T09:00:00Z")).toBe(
      `14/12/2026 ${new Date("2026-12-14T09:00:00Z").toLocaleTimeString("ar-EG-u-nu-latn", { hour: "2-digit", minute: "2-digit" })}`,
    );
  });

  it("are never built by hand in a screen", () => {
    const offenders: string[] = [];
    for (const file of [...walk("src/routes"), ...walk("src/components")]) {
      if (ALLOWED.has(file)) continue;
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (/toLocaleDateString\(/.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line)) {
          offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 70)}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("are never spelled by hand either: no 20-12-2026 or 20/12/2026 typed into a screen", () => {
    // The orders card printed «التسليم 20-12-2026» with dashes: the date came out of a template
    // string, not out of toLocaleDateString, so the first guard never saw it.
    const offenders: string[] = [];
    for (const file of [...walk("src/routes"), ...walk("src/components")]) {
      readFileSync(file, "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/\d{2}[-/]\d{2}[-/]\d{4}/.test(line)) offenders.push(`${file}:${i + 1}: ${line.trim().slice(0, 70)}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
