import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { settleWithin } from "./prefetch";

/**
 * الشاشة ما تستناش التحميل المسبق: الرئيسية كانت بتستنى ١١ قايمة قبل أول رسم، والراوتر بيعرض
 * «بنجيب البيانات…» طول ما اللودر شغال (Mena، 16 ديسمبر).
 */
describe("التحميل المسبق بمهلة", () => {
  it("ما بيستناش وعد ما بيرجعش", async () => {
    const t0 = Date.now();
    await settleWithin([new Promise(() => {}), new Promise(() => {})], 60);
    expect(Date.now() - t0).toBeLessThan(400);
  });

  it("وبيرجع فورًا لما الكل يخلص", async () => {
    const t0 = Date.now();
    await settleWithin([Promise.resolve(1), Promise.resolve(2)], 5_000);
    expect(Date.now() - t0).toBeLessThan(400);
  });

  it("والرئيسية بتحمّل بيه، مش بـPromise.all مفتوح", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/index.tsx"), "utf8");
    const loader = src.slice(src.indexOf("loader: ({ context: { queryClient: qc } })"));
    const body = loader.slice(0, loader.indexOf("component: Home"));
    expect(body).toMatch(/settleWithin\(/);
    // المهلة صغيرة: اللودر مش مكان للانتظار
    expect(body).toMatch(/settleWithin\([\s\S]*?,\s*\d{2,3},?\s*\)/);
  });

  it("وشاشة الانتظار الكاملة اتشالت: مفيش قراءة من الجهاز وقت الرسم", () => {
    // الشاشة الكاملة اللي كانت بتقرا deviceWorkedBefore() اتشالت (٢٠ ديسمبر ٢٠٢٦): أول فتح على
    // جهاز فاضي كان بيقف على سبينر كبير لحد ما التاريخ كله ينزل. الشاشة بقت هيكل عظمي، والتنزيل
    // بيبان في شريط صغير. الحارس القديم بقى نفي: مفيش قراءة من الجهاز وقت الرسم، عشان السيرفر
    // والعميل يرسموا نفس الحاجة (وده اللي كان بيعمل #418).
    const src = readFileSync(resolve(process.cwd(), "src/components/app/PendingScreen.tsx"), "utf8");
    const body = src.slice(src.indexOf("export function PendingScreen"));
    expect(body).not.toMatch(/deviceWorkedBefore\(/);
    expect(body).not.toMatch(/localStorage/);
    expect(body).not.toMatch(/animate-spin/);
  });
});
