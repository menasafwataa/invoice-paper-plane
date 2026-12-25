import { describe, expect, it } from "vitest";
import { withOfflineFallback } from "./offline-cache";

/**
 * **مفيش انتظار شبكة على مسار الفتح** (٢٥ ديسمبر ٢٥٢٦، vc282).
 *
 * مينا: «البرنامج يفتح من بيانات التليفون على طول». كان أي استعلام شاشة بيستنى الشبكة لحد
 * `NETWORK_WAIT_MS` (٤ ثواني) أو `FIGURE_WAIT_MS` (١٥ ثانية) قبل ما يرسم — شاشة بيضا وسطر
 * «النت بطيء — لسه بنحاول». الشاشة بترسم من الجهاز بعد ٣٠٠ مللي بالكتير.
 */
describe("سقف انتظار مسار الفتح", () => {
  it("قراءة بمهلة ١٥ ثانية بترجع في أقل من ثانية والشبكة معلّقة", async () => {
    const t0 = Date.now();
    const out = await withOfflineFallback("invoices", () => new Promise<string[]>(() => undefined), [] as string[], 15_000);
    const took = Date.now() - t0;
    expect(out).toEqual([]);
    expect(took).toBeLessThan(1_000);
  }, 20_000);
});
