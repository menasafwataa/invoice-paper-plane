import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryClient } from "@tanstack/react-query";
import { OFFLINE_KEYS, markServedFromDevice, resetServedCopies } from "./offline-cache";
import { WARM_STEPS, leftUndone, markWarmed, needsWarmUp, scheduleWarmUp, startWarmUp, stopWarmUpSchedule, warmStateSnapshot } from "./warmup";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

// The invoice-items step works on the device rather than through the query client, so it is
// stubbed here: this test is about the walk, not about that download.
vi.mock("./data", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./data")>();
  return {
    ...actual,
    warmLinesMirror: vi.fn(async () => true),
    downloadInvoicesInBackground: vi.fn(async () => true),
  };
});

/**
 * عميل استعلام وهمي: بعد باتش المزامنة التفاضلية بقى `runStep` بيسأل `getQueryCache()` قبل ما يمسح
 * قايمة، فالموك لازم يوفّرها — من غيرها الشاشة كانت هتقع في التست مش في البرنامج.
 */
/**
 * كاش فيه سجل للقايمة (من غير شاشة معلّقة ومن غير قراءة شغالة) — زي جهاز جديد قرا القايمة
 * بلا نت فاتحط فيها `[]`. من غير السجل ده `dropBeforeDownload` بترجّع false واختبار المسح
 * بيقيس حاجة مش موجودة (٢٠ ديسمبر ٢٠٢٦).
 */
const idleQuery = { getObserversCount: () => 0, state: { fetchStatus: "idle" } };

function mockClient(over: Record<string, unknown>): QueryClient {
  return {
    ...over,
    getQueryCache: () => ({ find: () => idleQuery }),
    setQueryData: () => undefined,
    getQueryData: () => undefined,
    invalidateQueries: async () => undefined,
  } as unknown as QueryClient;
}

describe("filling the device", () => {
  beforeEach(() => localStorage.clear());

  it("asks once per account, not once per start", () => {
    expect(needsWarmUp("u-1")).toBe(true);
    markWarmed("u-1");
    expect(needsWarmUp("u-1")).toBe(false);
    expect(needsWarmUp("u-2")).toBe(true);
  });

  it("does not trust a mark written by the version that counted a partial run as filled", () => {
    localStorage.setItem("mandoob-warm:v1:u-1", new Date().toISOString());
    expect(needsWarmUp("u-1")).toBe(true);
  });

  it("a device that has not run yet has nothing left undone, so a new account sees no warning", () => {
    expect(needsWarmUp("new-user")).toBe(true);
    expect(leftUndone("new-user")).toBe(false);
  });

  it("remembers that a finished run left something, and forgets it after a complete run", async () => {
    const qc = mockClient({ ensureQueryData: async () => { throw new Error("down"); } });
    await startWarmUp(qc, "u-9");
    expect(leftUndone("u-9")).toBe(true);
    const ok = mockClient({ ensureQueryData: async () => [] });
    await startWarmUp(ok, "u-9", { force: true });
    expect(leftUndone("u-9")).toBe(false);
  });

  it("only walks keys the mirror knows how to keep", () => {
    for (const step of WARM_STEPS) expect(OFFLINE_KEYS).toContain(step.key);
  });

  it("leaves the heavy downloads for a better connection, and does not call the device filled", async () => {
    Object.defineProperty(navigator, "connection", { value: { effectiveType: "2g" }, configurable: true });
    try {
      const seen: string[] = [];
      const qc = mockClient({
        ensureQueryData: async (opts: { queryKey: unknown[] }) => {
          seen.push(String(opts.queryKey[0]));
          return [];
        },
      });

      await startWarmUp(qc, "u-1");

      const heavy = WARM_STEPS.filter((s) => s.heavy).length;
      expect(heavy).toBeGreaterThan(0);
      // One heavy step works on the device rather than through the query client, so it never appears.
      expect(seen).toHaveLength(WARM_STEPS.length - 1 - (heavy - 1));
      expect(warmStateSnapshot()).toMatchObject({ running: false, failed: 0, deferred: heavy });
      /**
       * **التأجيل مش «ناقص»** (٢٠ ديسمبر ٢٠٢٦): الخطوة الثقيلة المؤجلة على شبكة بطيئة قرار مش فشل،
       * فالدورة بتتعلّم «خلصت» (`markWarmed`) — وإلا كانت تتعاد من أولها في كل فتحة (١٥/٦٠/٣٠٠
       * ثانية وبعدها كل ٥ دقايق). وزرار التنزيل بيفضل في الكارت لأن `leftUndone` بيشمل الثقيل
       * الغايب (`heavyMissing`).
       */
      expect(needsWarmUp("u-1")).toBe(false);
    } finally {
      Object.defineProperty(navigator, "connection", { value: undefined, configurable: true });
    }
  });

  it("marks the device filled when nothing FAILED (deferred is a decision, not a miss)", async () => {
    const qc = mockClient({ ensureQueryData: async () => [] });

    await startWarmUp(qc, "u-1");

    // ٢٠ ديسمبر ٢٠٢٦: التأجيل ما بقاش بيمنع «خلصت» — كان بيمنعها فالدورة تتعاد للأبد على شبكة بطيئة.
    expect(warmStateSnapshot().failed).toBe(0);
    expect(needsWarmUp("u-1")).toBe(false);
  });

  it("walks every step, keeps going after one fails, and marks the device filled", async () => {
    const seen: string[] = [];
    const qc = mockClient({
      ensureQueryData: async (opts: { queryKey: unknown[] }) => {
        const key = String(opts.queryKey[0]);
        seen.push(key);
        if (key === "products") throw new Error("refused");
        return [];
      },
    });

    await startWarmUp(qc, "u-1");

    // خطوتين مش بيروحوا للـquery client خالص: `invoices` بتنزّل لوحدها، و`invoice_items` بتشتغل
    // على الجهاز (٢٠ ديسمبر ٢٠٢٦).
    expect(seen).toHaveLength(WARM_STEPS.length - 2);
    // One list was lost, so this is not a filled device: the next start must try again instead of
    // remembering a run that left the app empty.
    expect(needsWarmUp("u-1")).toBe(true);
    expect(warmStateSnapshot()).toMatchObject({
      running: false,
      done: WARM_STEPS.length,
      failed: 1,
    });
  });
});

/**
 * A rep opens the app in the street, where the link is the exception. The lists used to be asked for
 * once, at startup, and only if the phone was online at that second: opened with no signal, the app
 * stayed empty and said it needed the network once, until it was closed and opened again online.
 */
describe("filling the phone without being asked", () => {
  const setLink = (up: boolean) => Object.defineProperty(navigator, "onLine", { value: up, configurable: true });
  const client = (seen: string[], failOn?: () => string | null) =>
    mockClient({
      ensureQueryData: async (opts: { queryKey: unknown[] }) => {
        const key = String(opts.queryKey[0]);
        if (failOn?.() === key) throw new Error("down");
        seen.push(key);
        return [];
      },
    });

  beforeEach(() => {
    localStorage.clear();
    stopWarmUpSchedule();
    vi.useFakeTimers();
  });

  /**
   * **التنزيل بقى بيكمّل بجد** (٢٠ ديسمبر ٢٠٢٦): بعد ما الخطوة الثقيلة بقت تستنى دورها بدل ما تتأجل،
   * التشغيل بياخد شوية قبل ما يخلص. التستات دي كانت بتقيس الحالة بعد `advance(0)` فبتلاقي
   * `running: true` وتفشل على إن `needsWarmUp` لسه true — وهي مش غلط، بس بدري.
   */
  const settle = async () => {
    for (let i = 0; i < 100; i += 1) {
      if (!(warmStateSnapshot() as unknown as { running?: boolean }).running) return;
      await vi.advanceTimersByTimeAsync(50);
    }
  };
  afterEach(() => {
    stopWarmUpSchedule();
    vi.useRealTimers();
    setLink(true);
  });

  it("downloads as soon as the link comes back, when the app was opened with no signal", async () => {
    const seen: string[] = [];
    const qc = client(seen);
    setLink(false);
    scheduleWarmUp(qc, "u-7");
    await vi.advanceTimersByTimeAsync(5_000);
    // Nothing is downloaded with no link, and nothing is forgotten either.
    expect(seen).toHaveLength(0);
    expect(needsWarmUp("u-7")).toBe(true);

    setLink(true);
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(0);
    await settle();

    expect(seen.length).toBeGreaterThan(0);
    expect(needsWarmUp("u-7")).toBe(false);
  });

  it("tries again after a run that lost a list, and stops once the phone is full", async () => {
    const seen: string[] = [];
    let broken: string | null = "products";
    const qc = client(seen, () => broken);
    setLink(true);
    scheduleWarmUp(qc, "u-8");
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    expect(leftUndone("u-8")).toBe(true);
    expect(needsWarmUp("u-8")).toBe(true);

    broken = null;
    // The first retry is 15 seconds later, on its own.
    await vi.advanceTimersByTimeAsync(15_000);
    await settle();
    expect(leftUndone("u-8")).toBe(false);
    expect(needsWarmUp("u-8")).toBe(false);

    // Filled: asking again does nothing, and no timer is left waiting.
    const before = seen.length;
    scheduleWarmUp(qc, "u-8");
    await vi.advanceTimersByTimeAsync(300_000);
    expect(seen).toHaveLength(before);
  });

  it("waits longer after each failed run instead of asking every second", async () => {
    const seen: string[] = [];
    const qc = client(seen, () => "products");
    setLink(true);
    scheduleWarmUp(qc, "u-10");
    await vi.advanceTimersByTimeAsync(0);
    await settle();
    const afterFirst = seen.length;

    // Nothing at 5 seconds: the first retry is 15.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(seen).toHaveLength(afterFirst);
    await vi.advanceTimersByTimeAsync(10_000);
    await settle();
    expect(seen.length).toBeGreaterThan(afterFirst);
  });
});

/**
 * ensureQueryData answers from the cache without asking the server (query-core 5.x only prefetches
 * when revalidateIfStale is set, and no screen sets it). A list that was read with no link sits
 * there as an empty answer, so the walk called it downloaded and the phone stayed empty while every
 * screen said it needed the network once.
 */
describe("a list the device answered with nothing", () => {
  afterEach(() => {
    stopWarmUpSchedule();
    resetServedCopies();
  });

  it("is dropped before the walk, so the step really asks the server", async () => {
    resetServedCopies();
    markServedFromDevice("customers", Date.now());
    const dropped: string[] = [];
    const qc = mockClient({
      removeQueries: (filters: { queryKey: unknown[] }) => {
        dropped.push(String(filters.queryKey[0]));
        return undefined;
      },
      ensureQueryData: async () => [],
    });

    await startWarmUp(qc, "u-11", { force: true });

    expect(dropped).toContain("customers");
  });

  it("is left alone when the server answered it", async () => {
    resetServedCopies();
    const dropped: string[] = [];
    const qc = mockClient({
      removeQueries: (filters: { queryKey: unknown[] }) => {
        dropped.push(String(filters.queryKey[0]));
        return undefined;
      },
      ensureQueryData: async () => [],
    });

    await startWarmUp(qc, "u-12", { force: true });

    expect(dropped).toHaveLength(0);
  });
});

/**
 * The copy is written 600ms after the last query settles. A phone killed - or taken out of coverage -
 * in that window had a filled cache and an empty device: the run said «نزّلنا» while nothing was on
 * disk, and the next open offline found every list missing.
 */
describe("the device copy before the phone is called filled", () => {
  it("is written before the run is remembered as done", async () => {
    const order: string[] = [];
    vi.doMock("./offline-cache", async (importOriginal) => {
      const real = await importOriginal<typeof import("./offline-cache")>();
      return {
        ...real,
        flushOfflineCache: async () => {
          order.push("flush");
        },
      };
    });
    vi.resetModules();
    localStorage.clear();
    const mod = await import("./warmup");
    const qc = mockClient({
      ensureQueryData: async () => [],
      getQueryCache: () => ({ getAll: () => [] }),
    });
    const realMark = mod.needsWarmUp;
    await mod.startWarmUp(qc, "u-13", { force: true });
    order.push(mod.needsWarmUp("u-13") ? "not-marked" : "marked");
    expect(order).toEqual(["flush", "marked"]);
    expect(typeof realMark).toBe("function");
    vi.doUnmock("./offline-cache");
    vi.resetModules();
  });
});

/**
 * A list that is in the offline key set but not in the warm-up has no copy on the phone, and a
 * screen that reads it either throws (the reports page: an empty page, no note) or shows an empty
 * list that reads as "there is nothing" (the activity log). Every whole list is downloaded.
 */
describe("every whole list in the offline set is downloaded", () => {
  const perEntity = new Set(["invoice_items", "party_invoices", "party_payments", "member_cash", "stock_movements", "wanted"]);
  it("has a warm-up step", async () => {
    const { OFFLINE_KEYS } = await import("./offline-cache");
    const { WARM_STEPS } = await import("./warmup");
    const keys = new Set(WARM_STEPS.map((s) => s.key));
    const missing = OFFLINE_KEYS.filter((k) => !perEntity.has(k) && !keys.has(k));
    expect(missing).toEqual([]);
  });
});

/**
 * **الشك معناه «محتاج تنزيل»** (٢٠ ديسمبر ٢٠٢٦): تخزين مقفول (وضع خاص / مساحة ممتلئة / صلاحية
 * مرفوضة) كان بيخلّي `needsWarmUp` ترجّع `false`، فالبرنامج يقول «خلص التنزيل» والبيانات ما نزلتش،
 * والشاشة تقول «لا توجد بيانات» بدل «لسه بتنزّل».
 */
describe("needsWarmUp لما التخزين يرمي", () => {
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  afterEach(() => {
    if (real) Object.defineProperty(globalThis, "localStorage", real);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("بترجّع true لو localStorage.getItem بيرمي", () => {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error("storage blocked");
        },
        setItem: () => {
          throw new Error("storage blocked");
        },
      },
    });
    expect(needsWarmUp("u1")).toBe(true);
  });
});
