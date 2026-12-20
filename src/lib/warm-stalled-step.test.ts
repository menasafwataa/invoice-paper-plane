import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **خطوة معلّقة بتوقف التنزيل كله** (٢٠ ديسمبر ٢٠٢٦).
 *
 * مينا فتح البرنامج بنت، والشريط وقف على «بيانات الموبايل: ١٣ من ٢٩» عشر دقايق، والشاشة فاضية.
 * السبب: الخطوات القابلة للاستكمال (`payments` · `invoices` · `invoice_items`) كانت بتشتغل **من غير
 * أي مهلة** — كل صفحة ١٢٠ ثانية وعدد الصفحات مفتوح، فطلب واحد بطيء أو معلّق بيسيب الدورة كلها
 * مستنية. الخطوات التانية كان ليها سقف ٣ دقايق، دي لأ.
 */
vi.mock("@/lib/offline-cache", () => ({
  isNotLoaded: () => true,
  setDownloadMode: () => {},
  downloadModeOn: () => false,
  servedCopiesSnapshot: () => [],
  flushOfflineCache: () => Promise.resolve(),
}));
vi.mock("sonner", () => ({ toast: Object.assign(() => {}, { success: () => {} }) }));

import { startWarmUp, warmStateSnapshot, type WarmStep } from "./warmup";

const step = (key: string, ensure: WarmStep["ensure"], resumable = false): WarmStep =>
  ({ key: key as WarmStep["key"], label: key, resumable, ensure });

beforeEach(() => localStorage.clear());

describe("خطوة معلّقة ما بتمنعش باقي التنزيل", () => {
  it("خطوة قابلة للاستكمال ما بترجعش ⇒ الدورة بتخلص واللي بعدها بيشتغل", async () => {
    const qc = new QueryClient();
    let reachedNext = false;
    const stuck = step("payments", () => new Promise(() => {}), true);
    const next = step("cheques", async () => {
      reachedNext = true;
      return { ok: true };
    });
    const run = startWarmUp(qc, "u1", { steps: [stuck, next], stepLimitMs: 40, force: true });
    // المهلة القديمة كانت مفتوحة: من غير السقف ده، الدورة ما بتخلصش أبدًا والتست بيفشل بالتوقيت.
    await Promise.race([run, new Promise((r) => setTimeout(r, 1500))]);
    expect(reachedNext).toBe(true);
    expect(warmStateSnapshot().running).toBe(false);
  });
});
