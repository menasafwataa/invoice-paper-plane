// @vitest-environment jsdom
import "fake-indexeddb/auto";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **في الوضع المحلي المرآة بتتحدّث** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع على المنشور): سند قبض ١ ج.م
 * اتسجل، `payments` و`invoices` اتكتبوا، لكن `payments:owner` و`invoices_full:owner` و
 * `invoices_recent:owner` و`home_summary` فضلوا على ٠١:٢٥.
 *
 * السبب في `writeSnapshotNow`: في الوضع المحلي، لو القوايم المتتبَّعة كلها على الجهاز، كانت بترجع
 * قبل ما تكتب أي مفتاح تاني (الملخصات والأسماء المتخصّصة بالمستخدم).
 */
vi.mock("@/lib/auth-session", () => ({ storedUserId: () => "u-local", lastUser: async () => "u-local" }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => true }));

const USER = "u-local";

describe("المرآة في الوضع المحلي", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("ملخص الرئيسية بيتكتب لما الكاش يجيب قيمة جديدة", async () => {
    const oc = await import("./offline-cache");
    // القوايم «الأساسية» موجودة على الجهاز فعلًا — ده اللي كان بيوقف الكتابة.
    await oc.writeOfflineEntry(USER, "invoices", { data: [{ id: "i1" }], savedAt: Date.now() - 5_000 } as never);
    // نفس المفتاح موجود على الجهاز بقيمة قديمة: ده اللي كان بيخلّي الدالة تعتبر «كل حاجة موجودة».
    await oc.writeOfflineEntry(USER, "home_summary", { data: { today: 100 }, savedAt: Date.now() - 60_000 } as never);
    const qc = new QueryClient();
    qc.setQueryData(["home_summary"], { today: 355 }, { updatedAt: Date.now() });
    await oc.flushOfflineCache(qc, USER);
    const saved = await oc.readOfflineEntry<{ today: number }>("home_summary", USER);
    expect(saved?.today).toBe(355);
  });
});
