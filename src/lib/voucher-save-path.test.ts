// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { settleSave, SAVE_DEADLINE_MS } from "./save-deadline";
import { setLocalOnly } from "./local-only";
import { stripComments } from "@/test/strip-comments";

/**
 * حارس مسار حفظ السند (٢٠ ديسمبر ٢٠٢٦، مينا: «بحاول اعمل سند قبض مش راضي تقيل جدا ومجمد»).
 *
 * الحفظ المحلي هو الحفظ: مفيش خطوة في المسار تمنع الزرار من الرجوع، وأي خطوة ليها سقف ٣ ثواني.
 */
const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

describe("settleSave: سقف ٣ ثواني", () => {
  it("وعد سريع بيرجع true", async () => {
    await expect(settleSave(Promise.resolve("ok"))).resolves.toBe(true);
  });

  it("وعد معلّق بيرجع false بعد السقف، مش بيعلّق", async () => {
    const started = Date.now();
    const done = await settleSave(new Promise(() => undefined), 300);
    const elapsed = Date.now() - started;
    expect(done).toBe(false);
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(1500);
  });

  it("السقف الافتراضي ٣ ثواني", () => {
    expect(SAVE_DEADLINE_MS).toBe(3000);
  });
});

describe("مسار حفظ السند في الشاشة", () => {
  const src = read("src/routes/_authenticated/statement.$kind.$id.tsx");

  it("الكتابة بتعدّي على السقف", () => {
    expect(src).toContain("await settleSave(write)");
    expect(src).toContain("const write = writeOrQueue({ op: \"payment\"");
  });

  it("مفيش انتظار لإعادة قراءة القوايم في مسار الحفظ", () => {
    expect(stripComments(src)).not.toContain('await qc.invalidateQueries({ queryKey: ["payments"] })');
    expect(src).toContain('void qc.invalidateQueries({ queryKey: ["payments"] })');
  });

  it("الشاشة بتتقفل وبتقول إنه اتحفظ", () => {
    const pay = src.slice(src.indexOf("const pay = async"));
    // القفل بقى في `closeDialog()` (٣٠ ديسمبر ٢٠٢٦): الشاشة بتقفل النافذة بدالة واحدة بتصفّر
    // المبلغ والبنود كمان، مش بـ`setPayOpen(false)` على طول. الشرط زي ما هو: بعد الحفظ النافذة بتتقفل.
    expect(pay).toMatch(/closeDialog\(\)|setPayOpen\(false\)/);
    expect(pay).toContain("اتحفظ على الجهاز");
  });

  it("نفس الحاجة في شاشة السندات (حذف) وفي كشف الحساب", () => {
    expect(read("src/routes/_authenticated/payments.tsx")).not.toContain('await qc.invalidateQueries({ queryKey: ["payments"] })');
  });
});

describe("حفظ السند بالوضع المحلي على بيانات مينا", () => {
  beforeEach(() => {
    localStorage.clear();
    setLocalOnly(true);
  });

  it("بيرجع في أقل من ٣ ثواني", async () => {
    const { writeOrQueue } = await import("./write-queue");
    // مستخدم محفوظ على الجهاز: مسار الحفظ المحلي مش بيسأل الشبكة.
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ refresh_token: "r", user: { id: "user-perf" } }));
    const started = Date.now();
    const outcome = await writeOrQueue({
      op: "payment",
      args: { party_type: "customer", party_id: "p1", party_name: "عميل", amount: 500, method: "نقدي", notes: null } as never,
    });
    const elapsed = Date.now() - started;
    console.log("SAVE_MS", JSON.stringify({ elapsed, outcome }));
    expect(["saved", "queued"]).toContain(outcome);
    expect(elapsed).toBeLessThan(SAVE_DEADLINE_MS);
    setLocalOnly(false);
  }, 20_000);
});
