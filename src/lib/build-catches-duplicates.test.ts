import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * **البوابة لازم تفشل على تصريح مكرر** (٢٧ ديسمبر ٢٠٢٦، حادثة `monthFrom`).
 *
 * `reports.tsx` كان فيه `const monthFrom` مرتين في نفس النطاق. **`tsc --noEmit` عدّاه**، و`vite build`
 * وقف عليه (`Identifier 'monthFrom' has already been declared`) — فأول رفعة على `main` فشلت في البناء
 * والويب اتأخر. القاعدة: البوابة فيها **بناء إنتاج حقيقي**، مش `tsc` وحدها.
 */
describe("البوابة فيها بناء إنتاج", () => {
  it("سكربت البوابة بيشغّل build مش tsc بس", () => {
    const gate = readFileSync(resolve(process.cwd(), "android-apk/gate.sh"), "utf8");
    expect(gate).toContain("npm run build");
    expect(gate).toContain("tsc --noEmit");
    expect(gate).toContain("vitest run");
  });

  it("تصريح مكرر بيفشل عند البناء (esbuild) — وده اللي tsc سابه يعدي", async () => {
    const esbuild = await import("esbuild").catch(() => null);
    if (!esbuild) return; // مفيش esbuild في البيئة: الفحص الأول كفاية
    const src = "export function f() { const monthFrom = 1; const monthFrom = 2; return monthFrom; }";
    expect(() => esbuild.transformSync(src, { loader: "ts" })).toThrow();
  });
});
