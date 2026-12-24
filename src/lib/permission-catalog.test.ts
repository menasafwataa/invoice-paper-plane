/**
 * الكشف لازم يطابق الكود، وإلا بيقدّم: شاشة جديدة تظهر في البرنامج وما تظهرش في الكشف معناها
 * صاحب الحساب بيوزّع صلاحيات على حاجة مش شايفها.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COMMANDS, SCREENS } from "./permission-catalog.generated";
import { PERMISSION_KEY_LIST } from "./permissions";

const ROUTES = join(process.cwd(), "src/routes/_authenticated");
const files = readdirSync(ROUTES).filter(
  (f) => f.endsWith(".tsx") && !f.endsWith(".test.tsx") && !f.endsWith(".orig") && f !== "route.tsx",
);

describe("كشف الصلاحيات مبني من الكود", () => {
  it("كل شاشة في الكود موجودة في الكشف، وكل سطر في الكشف ليه شاشة", () => {
    const inCode = files.map((f) => f.replace(/\.tsx$/, "")).sort();
    const inCatalog = SCREENS.map((s) => s.id).sort();
    expect(inCatalog).toEqual(inCode);
  });

  it("مفيش شاشة مرتين، وكل شاشة ليها عنوان", () => {
    const ids = SCREENS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SCREENS) expect(s.title.length, String(s.id)).toBeGreaterThan(0);
  });

  it("كل مفتاح بوابة في الكشف مفتاح صلاحية معروف", () => {
    for (const s of SCREENS) if (s.gate) expect(PERMISSION_KEY_LIST).toContain(s.gate as never);
  });

  it("كل دالة كتابة في data.ts ظاهرة كأمر في الكشف", () => {
    const data = readFileSync(join(process.cwd(), "src/lib/data.ts"), "utf8");
    const verbs = /^(save|add|update|delete|create|remove|import|restore|transfer|collect|apply|set|mark|merge|approve|reject|issue|pay|move|clear|assign|seed|close|open|send|record)/;
    const names = [...data.matchAll(/^export async function ([A-Za-z0-9_]+)/gm)]
      .map((m) => String(m[1]))
      .filter((n) => verbs.test(n))
      .sort();
    expect(COMMANDS.map((c) => String(c.id)).sort()).toEqual(names);
  });
});
