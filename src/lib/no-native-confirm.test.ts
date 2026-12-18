import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * ممنوع `window.confirm` في البرنامج.
 *
 * في الـAPK (Capacitor WebView) مفيش `onJsConfirm`، فـ`confirm` بترجع `false` من غير نافذة —
 * يعني كل سؤال كان بيترد عليه «لأ» في السكوت، وفواتير بسعر صفر أو كمية أكبر من المتوفر أو تجاوز
 * حد ائتمان كانت بترفض تتحفظ (بلاغ مينا، ١٨ ديسمبر). الحوار بقى `askConfirm` من مكوّنات البرنامج.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(resolve(process.cwd(), "src"));

describe("مفيش سؤال أصلي في البرنامج", () => {
  it("مفيش window.confirm / alert / prompt في أي ملف", () => {
    const offenders: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      // التعليقات مسموحة (بتحكي التاريخ)؛ النداء نفسه ممنوع.
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      if (/window\.(confirm|alert|prompt)\s*\(/.test(code)) offenders.push(f.replace(process.cwd() + "/", ""));
    }
    expect(offenders).toEqual([]);
  });

  it("الحوار مركّب في الـroute عشان يشتغل في أي شاشة", () => {
    const route = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/route.tsx"), "utf8");
    expect(route).toContain("ConfirmHost");
    expect(route).toMatch(/<ConfirmHost \/>/);
  });

  it("الأسئلة اللي كانت بتوقف الحفظ بقت أسئلة حقيقية بزرارين واضحين", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
    // التلاتة بتوع الحفظ: سعر صفر / كمية أكبر من المتوفر / حد الائتمان
    expect(src).toContain("فيه صنف سعره صفر");
    expect(src).toContain("الكمية أكبر من المتوفر");
    expect(src).toContain("سيتجاوز حد الائتمان");
    expect(src.match(/askConfirm\(/g)?.length ?? 0).toBeGreaterThanOrEqual(6);
    expect(src).toContain('confirmLabel: t("احفظ")');
  });
});
