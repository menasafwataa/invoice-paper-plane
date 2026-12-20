import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const STATUS = readFileSync(resolve(process.cwd(), "src/lib/offline-status.ts"), "utf8");

/**
 * #418: HTML السيرفر مش مطابق لأول رسم في المتصفح.
 *
 * `useNotLoaded` كانت بتقرا حالة الموديول وقت الرسم (والـsnapshot مجرد رقم نسخة)، فالسيرفر بيرسم
 * «القايمة موجودة» والمتصفح بيرسم «لسه ما نزلتش» ⇒ React بيعيد رسم الشجرة كلها.
 */
describe("useNotLoaded — الـhydration", () => {
  it("القيمة نفسها هي الـsnapshot، والسيرفر ثابت", () => {
    expect(STATUS).toContain("useSyncExternalStore(subscribeNotLoaded, () => isNotLoaded(key), () => false)");
  });

  it("مفيش قراءة للحالة بعد الـhook", () => {
    const body = STATUS.slice(STATUS.indexOf("export function useNotLoaded"), STATUS.indexOf("const NO_COPIES"));
    expect(body).not.toContain("return isNotLoaded(key);");
  });
});
