import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * سهم «افتح/روح» في RTL لازم يتقلب في الإنجليزي. `ChevronLeft` ثابت بيشاور لليسار — صح في العربي،
 * وغلط في الإنجليزي. الحارس بيلف على الشاشات وبيتأكد إن كل سهم من دول عليه `ltr:rotate-180`.
 */
function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) files(p, out);
    else if (p.endsWith(".tsx") && !p.includes(".test.")) out.push(p);
  }
  return out;
}

describe("أسهم الاتجاه", () => {
  it("كل ChevronLeft/ChevronRight في الشاشات بيتقلب في الإنجليزي", () => {
    const bad: string[] = [];
    for (const f of files("src/routes").concat(files("src/components")).filter((f) => !f.includes("/ui/"))) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/<Chevron(?:Left|Right)[^>]*>/g)) {
        if (!m[0].includes("ltr:rotate-180") && !m[0].includes("ltr:rotate-0")) bad.push(`${f}: ${m[0].slice(0, 60)}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
