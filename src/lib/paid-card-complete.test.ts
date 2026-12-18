import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PAID_CARD, PAID_FEATURES } from "./license";

/**
 * الكارت لازم يعرض كل ميزة مدفوعة في البرنامج — وده بيتحقق من الكود نفسه، مش من الذاكرة.
 *
 * اللي حصل فعلًا (١٧ ديسمبر): مينا فتح الكارت وسأل «دول بس اللي مدفوع؟» وكانت أعمار الديون
 * وتصدير Excel والفروع متقفولين في البرنامج ومالهمش ذكر على الكارت. الحارس ده بيمنع تكرارها.
 */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(p) && !/\.test\./.test(p)) out.push(p);
  }
  return out;
}

describe("كارت النسخة والتفعيل", () => {
  it("كل ميزة مقفولة بـfeatureUnlocked موجودة على الكارت", () => {
    const used = new Set<string>();
    for (const file of walk("src")) {
      const src = readFileSync(resolve(process.cwd(), file), "utf8");
      for (const m of src.matchAll(/featureUnlocked\("([A-Za-z]+)"\)/g)) used.add(m[1]!);
    }
    const onCard = new Set(PAID_CARD.map((i) => i.feature));
    const missing = [...used].filter((f) => !onCard.has(f as never));
    expect(missing, `ميزة مقفولة ومش على الكارت: ${missing.join("، ")}`).toEqual([]);
  });

  it("وكل ميزة في PAID_FEATURES ليها سطر على الكارت", () => {
    const onCard = new Set(PAID_CARD.map((i) => i.feature));
    const missing = PAID_FEATURES.filter((f) => !onCard.has(f));
    expect(missing).toEqual([]);
  });

  it("الكارت ما بيدّعيش ميزة مش موجودة في الكود", () => {
    const all = walk("src")
      .map((f) => readFileSync(resolve(process.cwd(), f), "utf8"))
      .join("\n");
    for (const item of PAID_CARD) {
      if (item.feature === "isPaid") continue;
      expect(all).toContain(`featureUnlocked("${item.feature}")`);
    }
  });

  it("مفيش ميزة متكررة بنفس الاسم مرتين", () => {
    const titles = PAID_CARD.map((i) => i.title);
    expect(new Set(titles).size).toBe(titles.length);
  });
});
