import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, existsSync } from "node:fs";

/**
 * الترتيب الأبجدي على أسماء الملفات بيخلط ميجريشنز Drizzle (اللي بتعمل الجداول) مع ميجريشنز
 * Supabase (اللي بتفترضها موجودة)، وقاعدة فاضية بتفشل في ٧٨ ميجريشن. الحارس ده بيمنع أي ملف
 * جديد يتضاف وينسى من الترتيب.
 */
describe("ترتيب الميجريشنز", () => {
  const order = readFileSync("migrations.order", "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

  it("كل ملف مذكور موجود، وكل ملف موجود مذكور مرة واحدة", () => {
    for (const f of order) expect(existsSync(f), `مذكور ومش موجود: ${f}`).toBe(true);
    const onDisk: string[] = [];
    for (const dir of ["drizzle/migrations", "supabase/migrations"]) {
      for (const f of readdirSync(dir)) if (f.endsWith(".sql")) onDisk.push(`${dir}/${f}`);
    }
    for (const f of onDisk) {
      expect(order.filter((x) => x === f).length, `ملف مش في الترتيب أو متكرر: ${f}`).toBe(1);
    }
  });

  it("كل ميجريشنز Drizzle قبل أول ميجريشن Supabase", () => {
    const lastDrizzle = order.map((f, i) => (f.startsWith("drizzle/") ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
    const firstSupabase = order.findIndex((f) => f.startsWith("supabase/"));
    expect(lastDrizzle).toBeGreaterThanOrEqual(0);
    expect(firstSupabase).toBeGreaterThan(lastDrizzle);
  });
});
