import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * **الشاشات لازم تترجم** (١٩ ديسمبر ٢٠٢٦).
 *
 * عيب حقيقي عدّى كل الحراس: `new-invoice.tsx` كان فيه
 * `.reduce((s2) => s2 + (Number(e.amount) || 0), 0)` — `e` مش في نطاق الـreduce الداخلي
 * (`TS2304`)، والتستات كلها عدّت لأنها بتختبر الدالة النقية `returnTaxShare` مش الشاشة.
 * حارس بيختبر جزء من الحكاية = حارس بيكدب.
 *
 * الحارس ده بيشغّل `tsc --noEmit` على المشروع كله: أي سطر مكسور في أي شاشة بيوقفه.
 * (٣٠ ثانية تقريبًا — تمنها أرخص من شاشة مش بتترجم توصل للمستخدم.)
 */
describe("المشروع بيترجم", () => {
  it("tsc --noEmit نضيف", () => {
    let out = "";
    let ok = true;
    try {
      execFileSync("npx", ["tsc", "--noEmit"], { encoding: "utf8", timeout: 180_000, stdio: "pipe" });
    } catch (e) {
      ok = false;
      const err = e as { stdout?: string; stderr?: string };
      out = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
    expect(ok, out.split("\n").slice(0, 20).join("\n")).toBe(true);
  }, 200_000);
});
