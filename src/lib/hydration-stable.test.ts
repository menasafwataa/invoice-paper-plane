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

const SRC = readFileSync(resolve(process.cwd(), "src/components/app/PendingScreen.tsx"), "utf8");

describe("شاشة الانتظار", () => {
  it("ما بتقراش الجهاز وقت الرسم", () => {
    expect(SRC).not.toContain("if (deviceWorkedBefore())");
    // القراءة موجودة، بس جوه useEffect (بعد التركيب).
    expect(SRC).toContain("setWorkedBefore(deviceWorkedBefore())");
    const effect = SRC.slice(SRC.indexOf("useEffect("), SRC.indexOf("useEffect(") + 200);
    expect(effect).toContain("deviceWorkedBefore()");
  });

  it("أول قيمة للهيكل العظمي false، يعني أول رسم = السبينر زي السيرفر", () => {
    expect(SRC).toContain("useState(false)");
  });
});
