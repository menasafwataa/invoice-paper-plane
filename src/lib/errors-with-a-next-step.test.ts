import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * An error with no next step is a dead end: «تعذر الحفظ» tells a shopkeeper what happened and
 * nothing about what to do. Every failure the person sees carries a step after the dash.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

describe("error messages", () => {
  it("say what to do next, not only what failed", () => {
    const bare: string[] = [];
    for (const file of walk("src")) {
      const text = readFileSync(file, "utf8");
      const re = /(?:toast\.error|setError)\(\s*t\("([^"]+)"\)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(text))) {
        const msg = String(m[1] ?? "");
        if (!/^(تعذر|مش قادر|مقدرتش|لا يوجد|مفيش)/.test(msg)) continue;
        // A dash is the usual shape; a second sentence with an instruction counts too.
        const hasStep = /—|جرّب|حاول|اتأكد|افتح|اقرن|وصّل|اختار|اكتب|صحّح|علّم|ضيف|كمّل/.test(msg);
        if (!hasStep) bare.push(`${file}: ${msg}`);
      }
    }
    expect(bare).toEqual([]);
  });
});
