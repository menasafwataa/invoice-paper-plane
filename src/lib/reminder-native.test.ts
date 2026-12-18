import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * المنبّه والإشعار مالهمش تغطية في التستات (مفيش محاكي أندرويد)، فالحارس ده بيثبّت الشروط اللي
 * مينا طلبها في الكود نفسه: ما يفتحش البرنامج، مفيش إشعار فاضي، ما يفتحش واتساب، والجدولة بترجع
 * بعد ريستارت الموبايل.
 */
describe("التذكير الأندرويدي", () => {
  const receiver = readFileSync("android-apk/native/ReminderReceiver.java", "utf8");
  const boot = readFileSync("android-apk/native/ReminderBootReceiver.java", "utf8");
  const plugin = readFileSync("android-apk/native/RemindersPlugin.java", "utf8");
  const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");

  it("مفيش إشعار فاضي: العدد صفر بيخرج قبل ما يتبني الإشعار", () => {
    expect(receiver).toMatch(/if \(count <= 0\) return;/);
  });

  it("ما بيفتحش البرنامج وما بيفتحش واتساب — إشعار بس", () => {
    expect(receiver).not.toMatch(/startActivity/);
    expect(receiver).not.toMatch(/whatsapp|wa\.me/i);
  });

  it("الجدولة بترجع بعد ريستارت الموبايل", () => {
    expect(manifest).toMatch(/BOOT_COMPLETED/);
    expect(boot).toMatch(/rescheduleFromPrefs/);
  });

  it("إذن الإشعارات مطلوب، ومفيش إذن = مفيش منبّه", () => {
    expect(manifest).toMatch(/POST_NOTIFICATIONS/);
    expect(plugin).toMatch(/canNotify/);
  });

  it("منبّه يومي متكرر — مش مرة واحدة", () => {
    expect(plugin).toMatch(/setInexactRepeating/);
    expect(plugin).toMatch(/INTERVAL_DAY/);
  });
});
