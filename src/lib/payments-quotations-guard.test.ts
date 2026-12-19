import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PERMISSION_KEYS } from "./permissions";

/**
 * الشاشتين الوحيدتين اللي كانوا بلا حارس: سندات القبض/الصرف وعروض الأسعار (١٩ ديسمبر ٢٠٢٦).
 *
 * الحارس بمفتاح **موجود** ومربوط بشاشة الصلاحيات اللي المالك بيشوفها — يعني قفل شغال مش قفل وهمي:
 * المالك يقفل «التحصيلات» فتقفل السندات، ويقفل «قوايم الأسعار» فتقفل العروض.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("حارس السندات وعروض الأسعار", () => {
  it("payments.tsx مقفول بمفتاح «التحصيلات»", () => {
    const src = read("src/routes/_authenticated/payments.tsx");
    expect(src).toContain('useDenied("collections"');
    expect(src).toContain("if (denied) return denied;");
  });

  it("quotations.tsx مقفول بمفتاح «قوايم الأسعار»", () => {
    const src = read("src/routes/_authenticated/quotations.tsx");
    expect(src).toContain('useDenied("price_lists"');
    expect(src).toContain("if (denied) return denied;");
  });

  it("المفتاحين ظاهرين في قايمة صلاحيات المالك", () => {
    const keys = PERMISSION_KEYS.map((k) => k.key);
    expect(keys).toContain("collections");
    expect(keys).toContain("price_lists");
  });
});
