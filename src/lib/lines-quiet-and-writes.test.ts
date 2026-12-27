import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **التنزيل ما بيقعدش في سكة الشاشة** (٢٢ ديسمبر ٢٠٢٦، مينا: «تجميد على كل الشاشات»).
 *
 * كان كل ٤ صفحات بيكتب المصفوفة المتراكمة كلها: على ١٠٧٣٤ فاتورة ده O(n²) — آلاف الميجابايت
 * مكتوبة والـGC شغال على طول. وكمان التنزيل كان بيزاحم الشاشة وهو شغال.
 *
 * الاختبار بيعدّ الكتابات على ٦٤ صفحة (كانت ١٦ كتابة كاملة، وبقت ٤ + الأخيرة)، وبيتأكد إن أي
 * لمسة بتوقف التنزيل لحد ما الجهاز يسكن.
 */

let pagesServed = 0;
const writes: number[] = [];
let touchHandlers: Array<() => void> = [];

vi.mock("@/lib/offline-cache", () => ((): Record<string, unknown> => {
  const __m = {
    readOfflineEntry: vi.fn(async () => []),
    writeOfflineEntry: vi.fn(async (_u: string, _k: string, entry: { data: unknown[] }) => {
      writes.push(entry.data.length);
    }),
    readLinesMirror: vi.fn(async () => undefined),
  };
  return {
    ...__m,
    writeOfflineEntryAnyName: async (userId: string, name: string, entry: unknown) => {
      const base = String(name).split(":")[0] ?? "";
      for (const alias of base && base !== name ? [name, base] : [name]) {
        await (__m as any).writeOfflineEntry(userId, alias, entry);
      }
    },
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
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u1" }));
vi.mock("@/integrations/supabase/client", () => {
  const page = async () => {
    // صفحة كل ١٠٠ مللي، عشان نقدر نلمس الشاشة بينها.
    await new Promise((r) => setTimeout(r, 100));
    pagesServed += 1;
    const rows = Array.from({ length: 300 }, (_, i) => ({ id: `r${pagesServed}-${i}`, invoice_id: `i${pagesServed}` }));
    return { data: pagesServed <= 64 ? rows : [], error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    gt: () => chain,
    abortSignal: () => page(),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ count: 300 * 64, error: null }).then(res),
  };
  return { supabase: { from: () => chain } };
});

import { syncInvoiceLines } from "./lines-sync";

describe("التنزيل والكتابة", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    pagesServed = 0;
    writes.length = 0;
    touchHandlers = [];
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: () => void) => {
        if (name === "pointerdown") touchHandlers.push(fn);
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("٦٤ صفحة بتتكتب ٤ مرات + مرة في الآخر، مش ١٦ مرة", async () => {
    const running = syncInvoiceLines({});
    await vi.advanceTimersByTimeAsync(600_000);
    const result = await running;
    expect(result.rows).toBe(300 * 64);
    // ٤ كتابات أثناء التنزيل + واحدة في الآخر.
    expect(writes.length).toBeLessThanOrEqual(5);
    expect(writes.length).toBeGreaterThanOrEqual(2);
  });

  it("لمسة على الشاشة بتوقف التنزيل لحد ما الجهاز يسكن ٣ ثواني", async () => {
    const running = syncInvoiceLines({});
    // المستخدم لمس الشاشة في نفس لحظة ما التنزيل بدأ (المستمعين بيتسجلوا في أول نداء).
    for (const fn of touchHandlers) fn();
    await vi.advanceTimersByTimeAsync(1_000);
    // لسه بيلف: مفيش صفحة اتطلبت.
    expect(pagesServed).toBe(0);
    // سكن: بيكمّل.
    await vi.advanceTimersByTimeAsync(4_000);
    expect(pagesServed).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(600_000);
    await running;
  });
});
