import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { formatDateTime } from "./format";

/**
 * سطر «أرقام من نسخة محفوظة — 16/12/2026 12:13 م» على الرئيسية.
 *
 * التاريخ بيتحسب بتوقيت القاهرة (dayFormat)، والوقت كان بيتحسب بتوقيت الجهاز (timeFormat من غير
 * timeZone)، فالسطر بيدمج تقويم القاهرة بساعة الموبايل. مينا شاف الساعة 00:14 سطر مكتوب فيه 12:13 م
 * — وقت لسه مجاش. القاعدة: السطر كله بتوقيت واحد، أفريقيا/القاهرة.
 */
describe("وقت سطر النسخة المحفوظة", () => {
  it("بيقرا الوقت بتوقيت القاهرة مش بتوقيت الجهاز", () => {
    // 22:13 UTC = 00:13 في القاهرة (UTC+2 في ديسمبر) = 16/12.
    const s = formatDateTime("2026-12-15T22:13:00Z");
    expect(s).toContain("16/12/2026");
    expect(s).not.toContain("22:13");
    expect(s).toMatch(/00:13|12:13/);
  });

  it("ونفس الحاجة في الصيف (UTC+3): 21:13 UTC = 00:13 في القاهرة", () => {
    const s = formatDateTime("2026-07-01T21:13:00Z");
    expect(s).toContain("02/07/2026");
    expect(s).not.toContain("21:13");
    expect(s).toMatch(/00:13|12:13/);
  });
});

describe("الفورمات نفسه", () => {
  it("فورمات الوقت بيسمّي توقيت القاهرة صراحةً، مش توقيت الجهاز", () => {
    // الاختبارات اللي فوق بتنجح على جهاز مظبوط على القاهرة حتى لو الكود غلط، فده يمسك الكود نفسه.
    const src = readFileSync(resolve(process.cwd(), "src/lib/format.ts"), "utf8");
    const start = src.indexOf("function timeFormat");
    expect(start).toBeGreaterThan(-1);
    expect(src.slice(start, start + 500)).toContain('timeZone: "Africa/Cairo"');
  });
});
