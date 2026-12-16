import { beforeEach, describe, expect, it, vi } from "vitest";

/** جهاز اشتغل قبل كده = البرنامج يفتح على طول. أول تثبيت = شاشة انتظار. */
vi.mock("./auth-session", () => ({ storedUserId: () => (globalThis as { __uid?: string | null }).__uid ?? null }));
vi.mock("./offline-cache", () => ({ lastLiveAtSnapshot: () => (globalThis as { __live?: number }).__live ?? 0 }));
vi.mock("./scope", () => ({ cacheScope: () => (globalThis as { __scope?: string }).__scope ?? "none" }));

import { deviceWorkedBefore } from "./device-history";

const g = globalThis as { __uid?: string | null; __live?: number; __scope?: string };

beforeEach(() => {
  g.__uid = null;
  g.__live = 0;
  g.__scope = "none";
});

describe("الجهاز اشتغل قبل كده؟", () => {
  it("أول تثبيت: لأ — شاشة الانتظار الكاملة مسموحة", () => {
    expect(deviceWorkedBefore()).toBe(false);
  });

  it("جهاز عنده نطاق محفوظ: أيوه — ممنوع شاشة تمنع الشغل", () => {
    g.__uid = "u1";
    g.__scope = "co-1:br-1";
    expect(deviceWorkedBefore()).toBe(true);
  });

  it("وجهاز عليه آخر رد من السيرفر: أيوه", () => {
    g.__uid = "u1";
    g.__live = Date.now();
    expect(deviceWorkedBefore()).toBe(true);
  });

  it("مفيش مستخدم على الجهاز: لأ", () => {
    g.__scope = "co-1";
    expect(deviceWorkedBefore()).toBe(false);
  });
});
