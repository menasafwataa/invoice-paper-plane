import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الرفض الحقيقي بيظهر في وقته** (١٨ ديسمبر ٢٠٢٦) — وبعد قرار ١٩ ديسمبر: **الطابور هو المُرسِل
 * الوحيد**.
 *
 * `writeOrQueue` بترجّع فورًا والحركة على الجهاز (العقد ما اتغيّرش)، وبعدها `oqueue-flush` بيبدأ دورة
 * الإرسال في التو. الدورة هي اللي بتقول «وصل»، وهي اللي بتحكي الرفض: الحركة تفضل في الطابور بـ
 * `lastError` وحدث `owrite-refused` بيطلع على الشاشة في نفس اللحظة. قبل ١٨ ديسمبر كان الرفض يستنى
 * ٥ محاولات = ٧٫٥ دقيقة على الأقل، وقبل ١٩ ديسمبر كان فيه «فحص سريع» بيبعت نفس الحركة بالتوازي مع
 * الدورة — فالسند كان بيتسجل مرتين، ولو الفحص سبق الدورة كان السجل بيتمسح قبل ما الدورة تعرف.
 */
const calls: string[] = [];
let behaviour: "ok" | "network" | "refuse" = "ok";

vi.mock("./data", () => ({
  savePayment: async (p: { id?: string }) => {
    calls.push(String(p?.id));
    if (behaviour === "network") throw new Error("Failed to fetch");
    if (behaviour === "refuse") throw Object.assign(new Error("new row violates row-level security"), { code: "42501" });
    return { id: p.id, amount: 100 };
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } },
}));

vi.mock("./local-payments", () => ({
  rememberLocalPayment: async () => undefined,
  markPaymentSynced: async () => undefined,
  markPaymentSyncFailed: async () => undefined,
  editLandedPayment: async () => undefined,
  markPaymentSyncedMany: async () => undefined,
  readPaymentSync: () => ({}),
  writePaymentSync: () => undefined,
}));

vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return { ...actual, markOfflineStale: async () => undefined };
});

const pay = { op: "payment" as const, args: { party_type: "customer", party_id: "p1", party_name: "عميل", amount: 100, notes: null } };

describe("a refused write", () => {
  beforeEach(() => {
    calls.length = 0;
    behaviour = "ok";
    localStorage.clear();
  });

  it("stays in the queue and says why", async () => {
    const { writeOrQueue, readWrites, flushWrites } = await import("./write-queue");
    const heard: string[] = [];
    const onRefused = (e: Event) => heard.push(String((e as CustomEvent).detail?.message ?? ""));
    window.addEventListener("owrite-refused", onRefused);
    behaviour = "refuse";
    expect(await writeOrQueue(pay as never)).toBe("queued");
    // الحفظ نفسه ما بيبعتش: الحركة على الجهاز بس لحد ما الدورة تشتغل.
    expect(calls).toHaveLength(0);
    const r = await flushWrites("u1", () => true);
    window.removeEventListener("owrite-refused", onRefused);
    expect(r.failed).toBe(1);
    // **قرار مينا**: المرفوض يفضل في الطابور بـ`lastError` — سند الفلوس ما يختفيش من البرنامج.
    const kept = readWrites("u1");
    expect(kept).toHaveLength(1);
    expect(kept[0]!.lastError).toContain("row-level security");
    expect(heard.join(" ")).toContain("row-level security");
    // ومحاولة واحدة بس على السيرفر — مش اتنين.
    expect(calls).toHaveLength(1);
  });

  it("a dead network keeps the move on the device and says nothing", async () => {
    const { writeOrQueue, readWrites, flushWrites } = await import("./write-queue");
    const heard: string[] = [];
    const onRefused = (e: Event) => heard.push(String((e as CustomEvent).detail?.message ?? ""));
    window.addEventListener("owrite-refused", onRefused);
    behaviour = "network";
    expect(await writeOrQueue(pay as never)).toBe("queued");
    await flushWrites("u1", () => true);
    window.removeEventListener("owrite-refused", onRefused);
    expect(readWrites("u1")).toHaveLength(1);
    expect(readWrites("u1")[0]!.lastError).toBeUndefined();
    expect(heard).toEqual([]);
  });
});
