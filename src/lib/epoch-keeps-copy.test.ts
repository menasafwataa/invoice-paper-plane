import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تغيّر نسخة البيانات (استيراد أو مسح) معناه إن النسخة اللي على الجهاز قديمة، مش إنها تتشال.
 *
 * قبل كده `hydrateOfflineCache` كانت بتمسح نسخة الجهاز كلها، فجهاز المندوب بعد ما الـepoch اتغيّر
 * بقى مفيهوش موردين ولا فواتير وطلب تنزيل 10,695 فاتورة على شبكة الموبايل — وكل الأرصدة
 * «غير متاح» والقوايم «لسه مش متحمّلة». الاختبار ده بيحرس النوع: النسخة تفضل، والثقة هي اللي تتمسح.
 */
const SRC = readFileSync("src/lib/offline-cache.ts", "utf8");

describe("تغيّر نسخة البيانات ما يمسحش نسخة الجهاز", () => {
  it("الفرع اللي بيتعامل مع الـepoch القديم بيسيب الصفوف ويعلمها قديمة", () => {
    const start = SRC.indexOf("export async function hydrateOfflineCache");
    expect(start).toBeGreaterThan(-1);
    const block = SRC.slice(start, SRC.indexOf("async function hydrateSnapshot", start));
    expect(block).not.toContain("clearOfflineMirror(userId)");
    expect(block).toContain("markAllOfflineStale(userId)");
  });
});
