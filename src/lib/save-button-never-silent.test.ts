import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { stripComments } from "@/test/strip-comments";

/**
 * **زرار الحفظ ما يسكتش** (٢٠ ديسمبر ٢٠٢٦، مينا: «بدوس حفظ مش راضي يحفظ» ولا رسالة).
 *
 * ١) الزرار كان مقفول على `editIncomplete` — ميت وساكت. بقى شغال، والدوسة بتقول السبب (التوست
 *    الموجود في `save`).
 * ٢) الحفظ بيسأل أسئلة («الاسم مش في القايمة» · «سعر صفر») وحوار السؤال كان بنفس `z-50` بتاع نافذة
 *    الدفع — بيطلع تحتها، والشاشة تبان ساكتة.
 * ٣) الحفظ اللي بياخد وقت: بعد ٣ ثواني سطر بيقول إنه لسه بيتحفظ.
 */
const DRAFT = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
const CONFIRM = readFileSync(resolve(process.cwd(), "src/components/app/ask-confirm.tsx"), "utf8");

describe("زرار الحفظ", () => {
  it("مش مقفول على editIncomplete — الدوسة بتقول السبب", () => {
    expect(stripComments(DRAFT)).not.toContain("disabled={saving || editIncomplete}");
    expect(DRAFT).toContain("if (editIncomplete) {");
    expect(DRAFT).toContain("الفاتورة لسه بتتقرا — الحفظ مقفول لحد ما تكتمل");
  });

  it("حوار السؤال فوق أي نافذة", () => {
    expect(CONFIRM).toContain('className="z-[70] max-w-md"');
  });

  it("الحفظ البطيء بيقول إنه بيتحفظ بعد ٣ ثواني", () => {
    expect(DRAFT).toContain("const [slowSave, setSlowSave] = useState(false);");
    expect(DRAFT).toContain("setTimeout(() => setSlowSave(true), 3_000)");
    expect(DRAFT).toContain("لسه بيتحفظ — الشغل اللي كتبته محفوظ على الجهاز");
  });
});
