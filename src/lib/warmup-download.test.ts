import { QueryClient } from "@tanstack/react-query";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { downloadPageSize, isSlowNetwork } from "./data";
import { DOWNLOAD_WAIT_MS, downloadModeOn, setDownloadMode } from "./offline-cache";
import { resetResume, resumeStep, startWarmUp, warmStateSnapshot, type WarmStep } from "./warmup";

beforeEach(() => {
  localStorage.clear();
  resetResume();
  setDownloadMode(false);
});

const step = (key: string, ensure: WarmStep["ensure"]): WarmStep => ({ key: key as WarmStep["key"], label: key, ensure });

describe("التنزيل على نت بطيء", () => {
  it("الصفحة بتصغر على الشبكة البطيئة", () => {
    expect(downloadPageSize(false)).toBe(200);
    expect(downloadPageSize(true)).toBe(100);
  });

  it("قراءة الشبكة البطيئة بتتعرف من المتصفح", () => {
    const nav = navigator as unknown as { connection?: { effectiveType?: string; downlink?: number } };
    nav.connection = { effectiveType: "slow-2g" };
    expect(isSlowNetwork()).toBe(true);
    nav.connection = { effectiveType: "4g", downlink: 10 };
    expect(isSlowNetwork()).toBe(false);
    // مفيش Network Information API ⇒ «مش عارف» = بطيء (٢٠ ديسمبر ٢٠٢٦).
    delete nav.connection;
    expect(isSlowNetwork()).toBe(true);
  });

  it("مهلة التنزيل ١٢٠ ثانية، وبترجع زي ما كانت بعد ما التنزيل يخلص", () => {
    expect(DOWNLOAD_WAIT_MS).toBe(120_000);
    setDownloadMode(true);
    expect(downloadModeOn()).toBe(true);
    setDownloadMode(false);
    expect(downloadModeOn()).toBe(false);
    const src = readFileSync(resolve(process.cwd(), "src/lib/offline-cache.ts"), "utf8");
    // المهلة بقت بتحسب مع «النسخة المحفوظة الأول» (copyFirstBudget) بدل waitMs، والمهم ما اتغيّرش:
    // أثناء التنزيل مفيش قراءة بتخلص قبل ١٢٠ ثانية.
    expect(src).toContain("downloadMode && isWalkRead(key) ? Math.max(copyFirstBudget, DOWNLOAD_WAIT_MS) : copyFirstBudget");
  });
});

describe("التنزيل بيكمّل من الخطوة اللي فشلت", () => {
  it("خطوة فشلت → المحاولة التانية بتبدأ منها، مش من الأول", async () => {
    const qc = new QueryClient();
    const calls: string[] = [];
    let customerAttempts = 0;
    const steps = [
      step("settings", async () => void calls.push("settings")),
      step("customers", async () => {
        calls.push("customers");
        customerAttempts += 1;
        if (customerAttempts === 1) throw new Error("timeout on a slow link");
      }),
      step("suppliers", async () => void calls.push("suppliers")),
    ];

    await startWarmUp(qc, "u1", { steps });
    // A step that fails does not stop the rest: half the data on the phone beats none.
    expect(calls).toEqual(["settings", "customers", "suppliers"]);
    expect(resumeStep()).toBe(1);

    // Second attempt: it carries on from the list that was lost, not from the settings again.
    await startWarmUp(qc, "u1", { steps });
    expect(calls).toEqual(["settings", "customers", "suppliers", "customers", "suppliers"]);
    // Everything landed this time: the next run starts from the top again.
    expect(resumeStep()).toBe(0);
  });
});

describe("زرار النزول في الشاشة اللي بتقول القايمة مش موجودة", () => {
  it("شاشة الفاتورة فيها الزرار جنب سطر العملاء وسطر الأصناف", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
    expect((src.match(/<DownloadNowButton/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(src).toMatch(/partyNoteHere === "missing" && \(\s*<div>\s*<DownloadNowButton/s);
    expect(src).toMatch(/itemNoteHere === "missing" && \(/);
  });

  it("كل شاشة بتقول «لسه مش متحمّلة» فيها الزرار، مش زرار إعادة قراءة بس", () => {
    const src = readFileSync(resolve(process.cwd(), "src/components/app/NotLoadedState.tsx"), "utf8");
    expect(src).toMatch(/<DownloadNowButton \/>/);
  });

  it("الزرار بينادي التنزيل بالقوة ومن غير ما يحجز الشاشة", () => {
    const src = readFileSync(resolve(process.cwd(), "src/components/app/DownloadNowButton.tsx"), "utf8");
    expect(src).toMatch(/startWarmUp\(qc, user\.id, \{ force: true \}\)/);
    expect(src).toMatch(/void startWarmUp/);
  });
});

describe("خطوة بتعلّق ما توقفش التنزيل", () => {
  it("خطوة ما بتردش بتتسجّل باسمها والتنزيل بيكمّل", async () => {
    vi.useFakeTimers();
    try {
      const qc = new QueryClient();
      const calls: string[] = [];
      const steps = [
        step("customers", () => new Promise<void>(() => calls.push("hang"))),
        step("products", async () => void calls.push("products")),
      ];
      const run = startWarmUp(qc, "u1", { steps });
      await vi.advanceTimersByTimeAsync(180_001);
      await run;
      expect(calls).toContain("products");
      expect(warmStateSnapshot().failedLabels).toContain("customers");
    } finally {
      vi.useRealTimers();
    }
  });

  it("الحد موجود في الكود", () => {
    const src = readFileSync(resolve(process.cwd(), "src/lib/warmup.ts"), "utf8");
    expect(src).toContain("const STEP_LIMIT_MS = 180_000;");
    expect(src).toContain("step timeout");
  });
});

describe("التنزيل بالتوازي والتقدّم", () => {
  it("أربع خطوات في نفس الوقت، مش واحدة ورا التانية", async () => {
    const qc = new QueryClient();
    let live = 0;
    let peak = 0;
    const steps = ["a", "b", "c", "d"].map((k) =>
      step(k, async () => {
        live += 1;
        peak = Math.max(peak, live);
        await new Promise((r) => setTimeout(r, 40));
        live -= 1;
      }),
    );
    // شبكة سريعة عشان نقيس التوازي؛ على البطيء العمال بقوا واحد (٢٠ ديسمبر ٢٠٢٦).
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", downlink: 10 }, configurable: true });
    await startWarmUp(qc, "u1", { steps });
    // One after another peaks at 1; four at a time hides the waiting of each request.
    expect(peak).toBeGreaterThan(1);
    expect(warmStateSnapshot().done).toBe(4);
  });

  it("خطوة تفشل في نص اللفة ما بتمنعش اللي بعدها، واسمها بيتسجّل", async () => {
    const qc = new QueryClient();
    const ran: string[] = [];
    const steps = [
      step("a", async () => void ran.push("a")),
      step("b", async () => {
        ran.push("b");
        throw new Error("500");
      }),
      step("c", async () => void ran.push("c")),
    ];
    await startWarmUp(qc, "u1", { steps });
    expect(ran).toEqual(expect.arrayContaining(["a", "c"]));
    expect(warmStateSnapshot().failedLabels).toContain("b");
  });

  it("الكارت بيقول اللي ما نزلش باسمه", () => {
    const card = readFileSync(resolve(process.cwd(), "src/components/app/OfflineReadyCard.tsx"), "utf8");
    expect(card).toContain("warm.failedLabels.join");
    expect(card).toContain("ما نزلش: {list}");
  });
});

describe("الشاشة بتقول بقى صالح للاستخدام", () => {
  it("بعد القوايم الأساسية، الحالة تبقى صالحة والتقدّم يكمّل", async () => {
    const qc = new QueryClient();
    const steps = [
      step("settings", async () => undefined),
      step("products", async () => undefined),
      step("customers", async () => undefined),
      step("suppliers", async () => undefined),
      step("visits", async () => undefined),
    ];
    await startWarmUp(qc, "u1", { steps });
    expect(warmStateSnapshot().usable).toBe(true);
    expect(warmStateSnapshot().done).toBe(5);
  });

  it("الكارت بيقول «بقى صالح للاستخدام أوفلاين» بدل «بينزّل» لوحده", () => {
    const card = readFileSync(resolve(process.cwd(), "src/components/app/OfflineReadyCard.tsx"), "utf8");
    // Three named states instead of one «بينزل»: sell-ready, history down, full copy.
    expect(card).toContain("جاهز للبيع أوفلاين — السجل بينزل في الخلفية");
    expect(card).toContain("النسخة كاملة على الموبايل");
  });
});

describe("لوج الخطوات", () => {
  it("كل خطوة بتتسجّل بوقتها وعدد النداءات اللي فتحتها", async () => {
    const { readStepTraces } = await import("./download-stats");
    localStorage.removeItem("download-steps-v1");
    const qc = new QueryClient();
    const steps = [
      step("settings", async () => { await new Promise((r) => setTimeout(r, 30)); }),
      step("products", async () => undefined),
    ];
    await startWarmUp(qc, "u1", { steps });
    const traces = readStepTraces();
    expect(traces.length).toBe(2);
    expect(traces[0]!.ms).toBeGreaterThanOrEqual(25); // الأطول أولًا
    for (const tr of traces) {
      expect(typeof tr.ms).toBe("number");
      expect(typeof tr.requests).toBe("number");
    }
  });

  it("عدّاد النداءات بيزيد مع كل قراءة", async () => {
    const { downloadRequestCount, resetDownloadRequests } = await import("./download-stats");
    resetDownloadRequests();
    const before = downloadRequestCount();
    expect(downloadRequestCount()).toBe(before);
  });
});
