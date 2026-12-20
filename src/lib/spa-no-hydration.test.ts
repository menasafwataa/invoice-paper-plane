import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CLIENT = readFileSync(resolve(process.cwd(), "src/client.tsx"), "utf8");
const CONFIG = readFileSync(resolve(process.cwd(), "vite.config.ts"), "utf8");

/**
 * #418 في الـAPK: الصفحة المحفوظة فاضية بالتصميم (SPA shell)، فأي hydration بيفشل في كل مسار.
 * الحل: `createRoot` في وضع الـSPA، و`hydrateRoot` للموقع المنشور بس.
 */
describe("client entry — الـSPA مابيعملش hydration", () => {
  it("SPA = createRoot على حاوية فاضية، والويب = hydrateRoot", () => {
    expect(CLIENT).toContain("if (!SPA) {");
    expect(CLIENT).toContain("hydrateRoot(document, app);");
    expect(CLIENT).toContain("createRoot(container).render(app);");
    expect(CLIENT).toContain('document.getElementById("app-root")');
  });

  it("الشرط من نفس المفتاح اللي البناء بيحطه", () => {
    expect(CLIENT).toContain("typeof __APK_SPA__ !== \"undefined\" && __APK_SPA__ === true");
    expect(CONFIG).toContain('__APK_SPA__: "true"');
  });

  it("مفيش hydrateRoot بيتنادى في وضع الـSPA", () => {
    // hydrateRoot جوّه فرع !SPA بس
    expect(CLIENT.indexOf("hydrateRoot(document, app);")).toBeGreaterThan(CLIENT.indexOf("if (!SPA) {"));
    expect(CLIENT.indexOf("hydrateRoot(document, app);")).toBeLessThan(CLIENT.indexOf("createRoot(container)"));
  });
});
