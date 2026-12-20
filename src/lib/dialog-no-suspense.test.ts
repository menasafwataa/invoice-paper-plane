import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * **ديالوج ما بيوقفش الشجرة** (٢٠ ديسمبر ٢٠٢٦).
 *
 * `useSuspenseQuery` جوّه ديالوج معناه: لو الاستعلام مش في الكاش (أول فتح، أو أوفلاين) الـsuspense
 * بيطلع لفوق ويلف الشاشة اللي تحت الديالوج كلها بالـfallback — المستخدم يشوف شاشة بيضا بدل
 * الديالوج. `VoucherEditDialog` كان كده، وكل باقي الشاشات بتستخدم `useQuery` + قيمة افتراضية.
 */
describe("ديالوجات المكوّنات", () => {
  const dir = resolve(process.cwd(), "src/components/app");
  const dialogs = readdirSync(dir).filter((f) => /Dialog.*\.tsx$/.test(f) && !f.includes(".test."));

  it("مفيش useSuspenseQuery في أي ديالوج", () => {
    expect(dialogs.length).toBeGreaterThan(0);
    const offenders = dialogs.filter((f) => readFileSync(resolve(dir, f), "utf8").includes("useSuspenseQuery("));
    expect(offenders).toEqual([]);
  });
});
