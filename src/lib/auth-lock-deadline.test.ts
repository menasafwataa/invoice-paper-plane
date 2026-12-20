import { describe, expect, it, vi } from "vitest";
import { AUTH_LOCK_WAIT_MS, boundedAuthLock } from "@/integrations/supabase/client";

/**
 * **قفل المصادقة ما يعلّقش البرنامج** (٢٠ ديسمبر ٢٠٢٦): تجديد التوكن في الخلفية بيمسك قفل المصادقة،
 * وكل طلب بيستنى القفل. لو التجديد ما ردّش، كل الشاشات تستنى معاه — وده اللي بيخلي الفتح ١٠-١٥
 * دقيقة على نت شغال.
 */
describe("قفل المصادقة", () => {
  it("لو الاستحواذ على القفل علّق، الدالة بتنفّذ وتكمّل مش تستنى للأبد", async () => {
    // قفل مسك وما ردّش (ولا بيمسك الـsignal): ده أسوأ من الحقيقي، ولازم نكمّل برضه.
    const stuck = new Promise<never>(() => {});
    const locks = { request: vi.fn(() => stuck) };
    Object.defineProperty(navigator, "locks", { configurable: true, value: locks });
    const started = Date.now();
    const result = await boundedAuthLock("sb-auth", 0, async () => "ok");
    expect(result).toBe("ok");
    expect(Date.now() - started).toBeLessThan(AUTH_LOCK_WAIT_MS + 1500);
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
  }, 15_000);

  it("من غير navigator.locks بينفّذ على طول", async () => {
    Object.defineProperty(navigator, "locks", { configurable: true, value: undefined });
    await expect(boundedAuthLock("x", 0, async () => 7)).resolves.toBe(7);
  });
});
