import { readFileSync } from "node:fs";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    // ملف تست جوه `src/routes` مش شاشة (٢٧ ديسمبر ٢٠٢٦): المشي كان بياخد `-uncosted.test.tsx`
    // ويحسبه شاشة مش بتفلتر الفترة. الاستثناء هنا، والـassertion نفسه ما اتلمسش.
    else if (/\.(test|spec)\.tsx?$/.test(name)) continue;
    else if (name.endsWith(".tsx")) out.push(path);
  }
  return out;
}

const screens = walk("src/routes").map((path) => ({ path, src: readFileSync(path, "utf8") }));
const users = screens.filter((s) => s.src.includes("invoicesWithLinesSinceQuery"));

const filtersByPeriod = (src: string) =>
  src.includes("inRange(") ||
  src.includes("inWindow(") ||
  /,\s*(rangeKey|range),\s*(now,\s*)?win\)/.test(src);

describe("قراءة الفواتير ببنودها: الفترة بتتفلتر في الشاشة", () => {
  it("القراءة نفسها بتحط حد أدنى بس، فالحد الأعلى على الشاشة", () => {
    const data = readFileSync("src/lib/data.ts", "utf8");
    const at = data.indexOf("async function invoicesWithLinesSinceRows(");
    expect(at).toBeGreaterThan(-1);
    const body = data.slice(at, at + 4000);
    expect(body).toContain("created_at >= fromIso");
    expect(body).not.toMatch(/created_at\s*<=\s*fromIso/);
  });

  it("كل شاشة بتقرا بفترة بتفلتر بـinRange أو بنفس نافذة الفترة", () => {
    const bad = users
      .filter((s) => !s.src.includes("invoicesWithLinesSinceQuery(null)"))
      .filter((s) => !filtersByPeriod(s.src))
      .map((s) => s.path);
    expect(bad).toEqual([]);
  });

  it("الشاشات اللي بتفوّض الفلتر لدالة: الدالة نفسها بتستخدم inRange", () => {
    const libs = ["src/lib/profit-rank.ts", "src/lib/accounting.ts"].map((p) => readFileSync(p, "utf8"));
    for (const src of libs) expect(src).toContain("inRange(");
  });

  it("الاستثناء الوحيد: شاشة بتقرا كل الفواتير بلا فترة", () => {
    const all = users.filter((s) => s.src.includes("invoicesWithLinesSinceQuery(null)")).map((s) => s.path);
    expect(all).toEqual(["src/routes/_authenticated/balance-audit.tsx"]);
  });
});
