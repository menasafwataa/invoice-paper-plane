/**
 * أول رسم في المتصفح لازم يطابق HTML اللي جاي من السيرفر.
 *
 * `PendingScreen` هو شاشة الانتظار بتاعة الراوتر، فبيترسم في **كل** صفحة. كان بيقرا
 * `deviceWorkedBefore()` (من localStorage) وقت الرسم: السيرفر بيرسم السبينر، والمتصفح بيرسم
 * الهيكل العظمي → React بيعيد بناء الشجرة كلها (خطأ #418)، وده «وميض» في أول فتحة وبيبطّئها.
 *
 * القاعدة اللي الاختبار بيحميها: أي قرار بيتاخد من الجهاز (localStorage / navigator / Date)
 * ما يتاخدش وقت الرسم — يتاخد بعد التركيب في useEffect.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

const SRC = readFileSync(resolve(process.cwd(), "src/components/app/PendingScreen.tsx"), "utf8");

describe("شاشة الانتظار", () => {
  it("ما بتقراش الجهاز وقت الرسم", () => {
    /**
     * **الشاشة الكاملة اللي كانت بتقرا `deviceWorkedBefore()` اتشالت** (٢٠ ديسمبر ٢٠٢٦): البرنامج
     * بقى بيفتح فورًا باللي على الجهاز، والتنزيل بيبان في `WarmProgress`. فالسؤال بقى أوسع: مفيش
     * قراءة من الجهاز (localStorage ولا `deviceWorkedBefore`) في جسم الرسم خالص.
     */
    expect(stripComments(SRC)).not.toContain("deviceWorkedBefore");
    expect(SRC.split("return (")[0]).not.toContain("localStorage");
    expect(SRC).toContain("useEffect(");
  });

  it("ما بترسمش أي حالة انتظار — مفيش هيكل عظمي ولا سبينر", () => {
    // ٢٩ ديسمبر ٢٠٢٦: الشاشة بقت `return null` (صفر شاشات انتظار). الحارس بقى نفي.
    const code = stripComments(SRC);
    expect(code).not.toContain("animate-pulse");
    expect(code).not.toContain("aria-busy");
    expect(code).toContain("return null;");
  });
});
