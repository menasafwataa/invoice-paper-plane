import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withStepDeadline } from "./warmup";

/**
 * عيب #٧ من مراجعة المدفوعات (٢٢ ديسمبر ٢٠٢٦): مؤقّت سقف الخطوة ما كانش بيتشال لما الخطوة تخلص
 * قبله، فيسيب وعد مرفوض بلا معالج ومؤقّت شغال مع كل خطوة. الاختبار بيعدّ المؤقّتات الباقية.
 */
describe("سقف الخطوة", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("الخطوة اللي بتخلص قبل السقف ما بتسيبش مؤقّت شغال", async () => {
    const result = await withStepDeadline(Promise.resolve("ok"), 60_000, "خطوة");
    expect(result).toBe("ok");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("الخطوة اللي تعدّي السقف بترفض باسمها، وما بتسيبش مؤقّت", async () => {
    const never = new Promise<string>(() => undefined);
    const running = withStepDeadline(never, 5_000, "خطوة");
    await vi.advanceTimersByTimeAsync(6_000);
    await expect(running).rejects.toThrow(/step timeout/);
    expect(vi.getTimerCount()).toBe(0);
  });
});
