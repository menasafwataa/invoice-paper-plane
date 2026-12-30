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
vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    isNotLoaded: (key: string) => HEAVY.includes(key),
    setDownloadMode: () => {},
    downloadModeOn: () => false,
    servedCopiesSnapshot: () => [],
    flushOfflineCache: () => Promise.resolve(),
  };
  return {
    ...__m,
    readOfflineEntryAnyName: async (name: string, uid?: string | null) => {
      const base = String(name).split(":")[0] ?? "";
      const aliases = base && base !== name ? [name, base] : [name];
      let first: unknown;
      let seen = false;
      for (const alias of aliases) {
        const row = await (__m as any).readOfflineEntry(alias, uid);
        if (row === undefined) continue;
        if (!seen) { first = row; seen = true; }
        if (!(Array.isArray(row) && row.length === 0)) return row;
      }
      return seen ? first : undefined;
    },
  };
})());
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { success: () => {} }) }));

import { needsAnyDownload } from "./warmup";
import { stripComments } from "@/test/strip-comments";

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
    expect(stripComments(src)).not.toContain("if (!opts.steps) void probeDownloadStats();");
    expect(src).toContain("PROBE_DELAY_MS");
  });

  it("الخطوات الثقيلة ما بتخليش الدورة «ما خلصتش»", () => {
    const src = read("src/lib/warmup.ts");
    expect(stripComments(src)).not.toContain("failed === 0 && deferred === 0 && cancelled === 0");
    expect(src).toContain("const complete = failed === 0 && cancelled === 0;");
  });

  it("رابط بطيء ⇒ عامل تنزيل واحد", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("WARM_CONCURRENCY_SLOW");
    expect(src).toContain("slow ? WARM_CONCURRENCY_SLOW : WARM_CONCURRENCY");
  });
});
describe("وضع التنزيل ما بيمدّدش مهلة الشاشات", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

  it("التمديد لمفاتيح الدورة بس، مش لكل قراءة", () => {
    const src = read("src/lib/offline-cache.ts");
    expect(stripComments(src)).not.toContain("const budget = downloadMode ? Math.max(copyFirstBudget, DOWNLOAD_WAIT_MS) : copyFirstBudget;");
    expect(src).toContain("downloadMode && isWalkRead(key)");
  });

  it("isSlowLink بيعتبر «مفيش Network API» = بطيء", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("if (!c) return true;");
    expect(stripComments(src)).not.toContain("if (!c) return false;");
  });

  it("«ناقص» بيشمل القوايم الثقيلة الغايبة", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("heavyMissing");
    expect(src).toContain("setLeftUndone(userId, !complete || heavyMissing);");
  });

  it("تنزيل الفواتير اللي بيبدأ من شاشة ليه سقف", () => {
    const src = read("src/lib/data.ts");
    expect(src).toContain("INVOICES_DOWNLOAD_CAP_MS");
  });
});
describe("دورة التنزيل ما بتتعادش على الثقيل", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
  it("scheduleWarmUp بيقف لما الناقص يكون الثقيل بس", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("export function heavyOnlyMissing");
    expect(src).toContain("if (heavyOnlyMissing(userId)) return;");
  });
});
describe("الكتابة على قايمة الفواتير واحدة", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

  it("سقف التنزيل بيوقف التنزيل فعلًا (AbortSignal) والـsingleton ما بيتفضاش قبل ما يستقر", () => {
    const src = read("src/lib/data.ts");
    expect(src).toContain("stop.signal");
    expect(src).toContain("const capped = Promise.race([");
    expect(src).toContain("restoreMode();");
    expect(stripComments(src)).not.toContain("const rows = await Promise.race([");
  });

  it("سقف الخطوة الداخلي بيتحسب تأجيل مش فشل", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("did not finish downloading");
    expect(src).toContain("const capped =");
  });

  it("التمييز بعدد المستمعين على المفتاح، مش علم عام", () => {
    const src = read("src/lib/offline-cache.ts");
    expect(src).toContain("getObserversCount");
    expect(src).toContain("return observers === 0 || isNotLoaded(key);");
    expect(stripComments(src)).not.toContain("let walkRead = false;");
    expect(src).toContain("downloadMode && isWalkRead(key)");
  });

  it("توست النجاح ما بيدّعيش إن تاريخ الفواتير نزل", () => {
    const src = read("src/lib/warmup.ts");
    expect(src).toContain("تاريخ الفواتير لسه بينزل");
    expect(stripComments(src)).not.toContain('t("البيانات نزلت على الموبايل — التطبيق هيشتغل من غير نت.")');
  });

  it("السقف بيفكّ الوعد اللي الشاشة مستنيا حتى لو الصفحة الجارية ما رجعتش", () => {
    const src = read("src/lib/data.ts");
    expect(src).toContain("Promise.race([\n    run,");
  });

  it("النسخة التلقائية بتستنى سكون الدورة", () => {
    const src = read("src/lib/auto-backup.ts");
    expect(src).toContain("warm.running");
  });
});
describe("نسخة على الجهاز مش ناقصة", () => {
  it("الدورة ما بتعدّش نسخة الجهاز فشل", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
    expect(stripComments(src)).not.toContain("isNotLoaded(key) || fromDevice.has(key)");
    expect(src).toContain("some((key) => isNotLoaded(key));");
  });
});
describe("تنزيل ملغي ما بيكتبش", () => {
  it("الكتابة الجزئية بتتخطى بعد الإلغاء", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/data.ts"), "utf8");
    expect(src).toContain("if (signal?.aborted) throw new NeedsConnectionError();");
  });
});

describe("الشاشة الأولى ما تعلّقش على قايمة مالهاش نسخة", () => {
  it("Home بتستخدم useQuery وبتترسم من المحلي من غير بوابة تنزيل", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/index.tsx"), "utf8");
    expect(stripComments(src)).not.toContain("useSuspenseQuery(settingsQuery())");
    expect(stripComments(src)).not.toContain("useSuspenseQuery(teamQuery())");
    expect(stripComments(src)).not.toContain("useSuspenseQuery(notificationsQuery())");
    /**
     * **القرار اتغيّر** (٢٠ ديسمبر ٢٠٢٦، مينا: «البيانات لسه بتنزل دي مش عايزين اي حاجه تبان منها
     * خالص»): مفيش شاشة تنزيل في الرئيسية. الشاشة بتترسم من المحلي، والناقص بيتعرض جواها. اللي
     * فضل من التست القديم هو منع suspense على القوايم — ده لسه مطلوب.
     */
    expect(stripComments(src)).not.toContain("HomeDownloading");
    expect(stripComments(src)).not.toContain("البيانات لسه بتنزّل");
    expect(src).toContain("?? EMPTY_SETTINGS");
    // ممنوع placeholderData على الأرقام: صفر بيتقري «مافيش بيانات».
    expect(stripComments(src)).not.toContain("placeholderData: 0");
  });
});

describe("شاشة إدخال الفاتورة ما بتشتركش في القايمة كلها", () => {
  const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");

  it("مفيش useQuery/useSuspenseQuery على invoicesQuery في الشاشة", () => {
    const src = read("src/routes/_authenticated/new-invoice.tsx");
    expect(stripComments(src)).not.toContain("useQuery({ ...invoicesQuery()");
    expect(src).not.toMatch(/const invoicesWithPending = useInvoicesWithPending\(\);/);
    expect(src).toContain("qc.getQueryData<Invoice[]>(invoicesQuery().queryKey)");
  });

  it("المسودة بتتكتب مع كل تغيير مش بعد موقّت", () => {
    const src = read("src/routes/_authenticated/new-invoice.tsx");
    expect(stripComments(src)).not.toContain("}, 400);\n    return () => clearTimeout(timer);");
    // **الكتابة الفورية بقت نداء مباشر** (٣٠ ديسمبر ٢٠٢٦): `writeNow` بقى دالة بتتنادى من
    // `pagehide`/`visibilitychange` (الحفظ الأخير)، والكتابة مع كل تغيير بقت `writeWith(items);`
    // في نفس الـeffect. الشرط زي ما هو: مفيش موقّت — الكتابة بتحصل في اللحظة.
    expect(src).toContain("writeWith(items);");
    expect(src).toContain('window.addEventListener("pagehide", writeNow)');
  });
});
describe("شاشة الإدخال ما بتعلّقش على السندات كمان", () => {
  it("مفيش usePaymentsWithPending — السندات من الكاش وسندات الجهاز", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
    expect(src).not.toMatch(/const payments = usePaymentsWithPending\(\);/);
    expect(src).toContain("qc.getQueryData<Payment[]>(paymentsQuery().queryKey)");
    expect(src).toContain("usePendingPayments()");
  });
});
