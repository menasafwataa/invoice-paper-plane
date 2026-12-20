import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * **الفتح على نت ما يتعلّقش** (٢٠ ديسمبر ٢٠٢٦): «البرنامج بيقعد ١٠-١٥ دقيقة عشان يشتغل طول ما في
 * نت شغال، ومن غير نت بيفتح على طول». العيب مكانه مسار الفتح، مش الشبكة.
 *
 * الحراس هنا على الحاجات اللي بتخلّي دورة التنزيل تتعاد للأبد وتشتغل على الخيط الرئيسي.
 */
// نفس الخطوات اللي عليها علم `heavy` في WARM_STEPS (payments قابلة للاستكمال بس مش ثقيلة).
const HEAVY = ["invoices", "invoice_items"];
vi.mock("@/lib/offline-cache", () => ({
  isNotLoaded: (key: string) => HEAVY.includes(key),
  setDownloadMode: () => {},
  downloadModeOn: () => false,
  servedCopiesSnapshot: () => [],
  flushOfflineCache: () => Promise.resolve(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { success: () => {} }) }));

import { needsAnyDownload } from "./warmup";

const setLink = (value: unknown) => {
  Object.defineProperty(navigator, "connection", { configurable: true, value });
};

afterEach(() => {
  Object.defineProperty(navigator, "connection", { configurable: true, value: undefined });
  localStorage.clear();
});

describe("الخطوة الثقيلة المؤجلة مش «ناقصة»", () => {
  it("على شبكة بطيئة: قوايم ثقيلة ناقصة ما بتخليش الجهاز محتاج تنزيل", () => {
    setLink({ effectiveType: "2g" });
    localStorage.setItem("mandoob-warm:v2:u1", "2026-12-20T00:00:00Z");
    expect(needsAnyDownload("u1")).toBe(false);
  });

  it("على شبكة سريعة: نفس القوايم الناقصة بتخلي الجهاز محتاج تنزيل", () => {
    setLink({ effectiveType: "4g", downlink: 10 });
    localStorage.setItem("mandoob-warm:v2:u1", "2026-12-20T00:00:00Z");
    expect(needsAnyDownload("u1")).toBe(true);
  });
});

describe("مفيش شغل تقيل على مسار الفتح", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

  it("النسخة التلقائية ما بتشتغلش في نفس لحظة الفتح", () => {
    const src = read("src/lib/auto-backup.ts");
    expect(src).not.toMatch(/if \(!userId\) return;\s*\n\s*void runAutoBackup\(userId\);/);
    expect(src).toContain("AUTO_BACKUP_DELAY_MS");
  });

  it("قياس الرابط بيتأخر عن أول الدورة", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).not.toContain("if (!opts.steps) void probeDownloadStats();");
    expect(src).toContain("PROBE_DELAY_MS");
  });

  it("الخطوات الثقيلة ما بتخليش الدورة «ما خلصتش»", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).not.toContain("failed === 0 && deferred === 0 && cancelled === 0");
    expect(src).toContain("const complete = failed === 0 && cancelled === 0;");
  });

  it("رابط بطيء ⇒ عامل تنزيل واحد", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("WARM_CONCURRENCY_SLOW");
    expect(src).toContain("slow ? WARM_CONCURRENCY_SLOW : WARM_CONCURRENCY");
  });
});
