import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchSpy = vi.fn(async () => {
  throw new Error("no network in this test");
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
    auth: { getSession: async () => ({ data: { session: null } }) },
  },
}));

const { setLocalOnly } = await import("./local-only");
const { activityQuery } = await import("./data");
const { isNotLoaded } = await import("./offline-cache");
const { stepRunsHere } = await import("./warmup");
const { writeOfflineEntry, resetOfflineCacheForTests } = await import("./offline-cache");

beforeEach(async () => {
  localStorage.clear();
  await resetOfflineCacheForTests();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  setLocalOnly(false);
  vi.unstubAllGlobals();
});

describe("الشريط في الوضع المحلي: الخطوات اللي مش بتيجي من السيرفر مش «ناقصة»", () => {
  it("سجل النشاط بيتقرا من الجهاز من غير ما يتعلّم «ما نزلش»", async () => {
    setLocalOnly(true);
    localStorage.setItem("sb-test-auth-token", JSON.stringify({ user: { id: "u-strip" }, refresh_token: "r" }));
    const rows = await (activityQuery().queryFn as () => Promise<unknown[]>)();
    expect(Array.isArray(rows)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isNotLoaded("activity")).toBe(false);
  });

  it("الخطوات اللي بتسحب من السيرفر ما بتحسبش «ناقصة» في الوضع المحلي", () => {
    setLocalOnly(true);
    expect(stepRunsHere({ key: "invoices" })).toBe(false);
    expect(stepRunsHere({ key: "invoice_items" })).toBe(false);
    expect(stepRunsHere({ key: "invoices_page" })).toBe(false);
    expect(stepRunsHere({ key: "activity" })).toBe(true);
  });

  it("وفي وضع المزامنة الخطوات بترجع تتحسب", () => {
    setLocalOnly(false);
    expect(stepRunsHere({ key: "invoices" })).toBe(true);
  });
});
