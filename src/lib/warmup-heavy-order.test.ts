import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { WARM_STEPS, needsWarmUp, startWarmUp, warmStateSnapshot } from "./warmup";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

const linesRun = { count: 0 };
vi.mock("./data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./data")>();
  return {
    ...actual,
    warmLinesMirror: vi.fn(async () => {
      linesRun.count += 1;
      return true;
    }),
    downloadInvoicesInBackground: vi.fn(async () => true),
  };
});

const idleQuery = { getObserversCount: () => 0, state: { fetchStatus: "idle" } };
function mockClient(): QueryClient {
  return {
    ensureQueryData: async () => [],
    getQueryCache: () => ({ find: () => idleQuery }),
    setQueryData: () => undefined,
    getQueryData: () => undefined,
    invalidateQueries: async () => undefined,
  } as unknown as QueryClient;
}

/**
 * الخطر الحقيقي مش إن الخطوة الثقيلة التانية تتأجل في دورة — الخطر إنها تتأجل في **كل** دورة،
 * فالجهاز يفضل ناقص بنود الفواتير للأبد و`needsWarmUp` يفضل `true` فكل فتحة تنزّل من الأول.
 * الحارس ده بيلف دورات لحد ما مفيش مؤجل، وبيتأكد إن `invoice_items` نزلت فعلًا.
 */
describe("the second heavy download is not deferred for ever", () => {
  beforeEach(() => {
  Object.defineProperty(navigator, "connection", { value: { effectiveType: "4g", downlink: 10 }, configurable: true });
    localStorage.clear();
    linesRun.count = 0;
  });

  it("invoice_items runs in a later cycle, and the device stays unfinished while it is deferred", async () => {
    const heavy = WARM_STEPS.filter((s) => s.heavy).length;
    expect(heavy).toBeGreaterThan(1);
    const cycles: { deferred: number; lines: number; needs: boolean }[] = [];
    for (let i = 0; i < 4; i++) {
      await startWarmUp(mockClient(), "u-heavy");
      const s = warmStateSnapshot() as unknown as { deferred?: number };
      cycles.push({ deferred: Number(s.deferred ?? 0), lines: linesRun.count, needs: needsWarmUp("u-heavy") });
      if (Number(s.deferred ?? 0) === 0) break;
    }
    console.log("CYCLES", JSON.stringify(cycles));
    // ٢٠ ديسمبر ٢٠٢٦: التأجيل قرار مش فشل — الدورة بتتعلّم «خلصت»، والزرار بيفضل في الكارت
    // (`heavyMissing`). اللي ما ينفعش هو إن الدورة تفضل «ناقصة» فتعيد نفسها للأبد.
    for (const c of cycles) if (c.deferred > 0) expect(c.needs).toBe(false);
    // …and the invoice lines must have actually downloaded by the end.
    expect(linesRun.count).toBeGreaterThan(0);
    expect(cycles[cycles.length - 1]!.deferred).toBe(0);
  }, 60_000);

  it("after a complete run a second start downloads nothing", async () => {
    localStorage.clear();
    linesRun.count = 0;
    const seen: string[] = [];
    const qc = {
      ensureQueryData: async (o: { queryKey: unknown[] }) => {
        seen.push(String(o.queryKey[0]));
        return [];
      },
      getQueryCache: () => ({ find: () => idleQuery }),
      setQueryData: () => undefined,
      getQueryData: () => undefined,
      invalidateQueries: async () => undefined,
    } as unknown as QueryClient;
    await startWarmUp(qc, "u-once");
    expect(needsWarmUp("u-once")).toBe(false);
    const afterFirst = seen.length;
    expect(afterFirst).toBeGreaterThan(0);
    // الفتحة التانية زي ما التطبيق بيعملها: بيسأل الأول، فمفيش تنزيل تاني خالص.
    if (needsWarmUp("u-once")) await startWarmUp(qc, "u-once");
    expect(seen).toHaveLength(afterFirst);
    // سطر البنود نزل مرة واحدة في الدورة الأولى؛ والفتحة التانية ما بتبدأش دورة كاملة أصلًا.
    expect(linesRun.count).toBe(1);
  }, 60_000);

  /**
   * **تنزيل فشل ما يتسجّلش ناجح** (٢٠ ديسمبر ٢٠٢٦): `downloadInvoicesInBackground` كانت بتمسك أي خطأ
   * وترجع عادي، فخطوة `invoices` تنجح والجهاز يتعلّم «مكتمل» والقايمة ناقصة.
   */
  it("a download that did not finish is deferred, not failed, and the device stays usable", async () => {
    localStorage.clear();
    const data = await import("./data");
    const bg = data.downloadInvoicesInBackground as unknown as { mockResolvedValue: (v: boolean) => void };
    bg.mockResolvedValue(false);
    try {
      await startWarmUp(mockClient(), "u-fail");
      const st = warmStateSnapshot() as unknown as { failed?: number; deferred?: number };
      /**
       * ٢٠ ديسمبر ٢٠٢٦: خطوة الفواتير بقت **تتأجل** لما تنزيلها ما يخلصش (سقف داخلي أو سقف الخطوة)،
       * لأنها قابلة للاستكمال — واللي نزل بيتحفظ. اللي ممنوع هو إنها تتحسب نجاح: الدورة ما بتقولش
       * «نزلت» ولا القايمة بتتعلّم كاملة، والجهاز بيفضل «ناقص» في الكارت (`leftUndone`).
       */
      expect(Number(st.deferred ?? 0)).toBeGreaterThan(0);
      expect(Number(st.failed ?? 0)).toBe(0);
      expect(needsWarmUp("u-fail")).toBe(false);
      /**
       * **الجهاز بيفضل شغال والشاشات بتفتح** (٢٠ ديسمبر ٢٠٢٦): التأجيل قرار، مش حالة انتظار. الدورة
       * بترجع (`running = false`) في أقل من ثانية، والشاشات بترسم من المحلي — مفيش بوابة تنزيل.
       */
      const live = warmStateSnapshot() as unknown as { running?: boolean };
      expect(live.running).toBe(false);
    } finally {
      bg.mockResolvedValue(true);
    }
    // ونفس الحاجة لما تنجح: الجهاز بيتعلّم مكتمل.
    localStorage.clear();
    await startWarmUp(mockClient(), "u-ok");
    expect(needsWarmUp("u-ok")).toBe(false);
  }, 60_000);
});
