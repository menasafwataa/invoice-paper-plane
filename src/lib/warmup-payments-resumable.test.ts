import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { WARM_STEPS } from "./warmup";
import { stripComments } from "@/test/strip-comments";

/**
 * خطوة «السندات» كانت **مش** resumable، وحدها من بين القوايم الكبيرة.
 *
 * يعني كانت بتشتغل تحت سقف ١٨٠ ثانية للخطوة (`STEP_LIMIT_MS`). على نت الموبايل، ٣٨٩٧ سند ما بيخلصوش
 * في ٣ دقايق، فالخطوة كانت بتتقطع في النص، والقايمة المحفوظة (كل ٤ صفحات = ٢٠٠٠ صف) هي اللي الشاشة
 * بتعدّها. النتيجة اللي مينا شافها: «ناقص 1897 مستند» — و٣٨٩٧ − ٢٠٠٠ = ١٨٩٧ بالحرف.
 *
 * والأسوأ: كل إعادة محاولة كانت بتبدأ من الأول وتتقطع في نفس المكان، فالتنزيل ما بيكملش أبدًا على
 * نت بطيء.
 */
const WARMUP = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");

describe("خطوات التنزيل الكبيرة بتكمل من مكانها", () => {
  it("خطوة السندات resumable، زي الفواتير", () => {
    const payments = WARM_STEPS.find((s) => s.key === "payments");
    expect(payments?.label).toBe("السندات");
    expect(payments?.resumable).toBe(true);
  });

  it("أي خطوة بتنزّل قايمة كاملة (heavy) لازم تكون resumable — القاعدة للنوع كله", () => {
    // من غير كده السقف ١٨٠ ثانية بيقطعها في النص، وكل محاولة تبدأ من الأول.
    const heavy = WARM_STEPS.filter((s) => s.heavy);
    expect(heavy.length).toBeGreaterThanOrEqual(2);
    for (const step of heavy) expect(step.resumable, step.label).toBe(true);
  });

  it("والسندات مش heavy: الأرصدة بتتحسب منها، ما ينفعش تتأجل على نت بطيء", () => {
    const payments = WARM_STEPS.find((s) => s.key === "payments");
    expect(payments?.heavy).toBeFalsy();
  });

  it("كل الخطوات تحت سقف المهلة، والاستكمال بيحصل من آخر صفحة", () => {
    // ٢٠ ديسمبر ٢٠٢٦: الاستثناء اتشال — طلب معلّق كان بيسيب الشريط على «١٣ من ٢٩» لربع ساعة.
    expect(stripComments(WARMUP)).not.toContain("await (step.resumable");
    expect(WARMUP).toContain("STEP_LIMIT_MS");
    expect(WARMUP).toContain("if (timedOut) {");
  });
});
