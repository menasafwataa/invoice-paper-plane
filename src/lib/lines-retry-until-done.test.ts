import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **صفحة وقعت مش نهاية التنزيل** (٢٢ ديسمبر ٢٠٢٦).
 *
 * كان: ٣ محاولات وبعدها `throw` — التنزيل يقف عند أول صفحة تعاند، والناقص يفضل ناقص لحد ما حد
 * يدوس تاني. على شبكة موبايل ده معناه إن البنود ما بتكملش أبدًا. دلوقتي: نفس الصفحة بتتطلب تاني
 * بنفس الـcursor بفاصل بيكبر، لحد ما تنزل أو المستخدم يوقف — ومن غير أي مسح للي نزل.
 */

let failsLeft = 0;
let pages = 0;
const saved: unknown[][] = [];

vi.mock("@/lib/offline-cache", () => ({
  readOfflineEntry: vi.fn(async () => [{ id: "l0", invoice_id: "i0" }]),
  writeOfflineEntry: vi.fn(async (_u: string, _k: string, payload: { data: unknown[] }) => void saved.push(payload.data)),
  readLinesMirror: vi.fn(async () => undefined),
}));
vi.mock("@/lib/session", () => ({ currentUserId: async () => "u-1" }));
vi.mock("@/integrations/supabase/client", () => {
  const page = async () => {
    if (failsLeft > 0) {
      failsLeft -= 1;
      throw new Error("canceling statement due to statement timeout");
    }
    pages += 1;
    return { data: pages === 1 ? [{ id: "l1", invoice_id: "i1" }] : [], error: null };
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    gt: () => chain,
    abortSignal: () => page(),
    then: (res: (v: unknown) => unknown) => Promise.resolve({ count: 2, error: null }).then(res),
  };
  return { supabase: { from: () => chain } };
});

import { syncInvoiceLines } from "./lines-sync";

describe("التنزيل بيكمّل بدل ما يقف عند صفحة", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("صفحة فشلت ٥ مرات ورجعت: التنزيل خلص، واللي كان على الجهاز ما اتمسحش", async () => {
    failsLeft = 5;
    pages = 0;
    saved.length = 0;
    const running = syncInvoiceLines({});
    await vi.advanceTimersByTimeAsync(180_000);
    const result = await running;
    expect(result.stopped).toBe(false);
    // سطر الجهاز (l0) + السطر اللي نزل (l1)
    expect(result.rows).toBe(2);
    expect(result.invoices).toBe(2);
    expect(saved[saved.length - 1]).toHaveLength(2);
  });

  it("ولو المستخدم وقف، التنزيل بيردّ بسرعة واللي نزل بيفضل محفوظ", async () => {
    failsLeft = 999;
    pages = 0;
    saved.length = 0;
    const started = Date.now();
    // اللحظة اللي التنزيل ردّ فيها — الساعة بتتقدم لآخر الاختبار، فالقياس من هنا.
    let stoppedAt = 0;
    const running = syncInvoiceLines({ shouldStop: () => Date.now() - started > 1_200 }).then((r) => {
      stoppedAt = Date.now();
      return r;
    });
    await vi.advanceTimersByTimeAsync(60_000);
    const result = await running;
    expect(result.stopped).toBe(true);
    // وقف في أقل من ٤ ثواني: الإيقاف بيتسمع منه بين المحاولات مش بعد ما التلاتة تخلص.
    expect(stoppedAt - started).toBeLessThan(4_000);
    expect(result.rows).toBe(1); // سطر الجهاز زي ما هو
  });
});
