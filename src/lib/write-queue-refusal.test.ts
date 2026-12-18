import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * **الرفض الحقيقي بيظهر في وقته** (١٨ ديسمبر ٢٠٢٦).
 *
 * `writeOrQueue` بترجّع فورًا والحركة على الجهاز (العقد ما اتغيّرش)، وبعدها محاولة سيرفر واحدة في
 * الخلفية: لو رجعت رفض (صلاحية/تحقق) الحركة تتشال من الطابور والسبب يطلع على الشاشة في نفس اللحظة.
 * قبل كده كان الرفض يستنى ٥ محاولات = ٧٫٥ دقيقة على الأقل.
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
    const { writeOrQueue, readWrites } = await import("./write-queue");
    const heard: string[] = [];
    const onRefused = (e: Event) => heard.push(String((e as CustomEvent).detail?.message ?? ""));
    window.addEventListener("owrite-refused", onRefused);
    behaviour = "refuse";
    expect(await writeOrQueue(pay as never)).toBe("queued");
    await new Promise((r) => setTimeout(r, 10));
    window.removeEventListener("owrite-refused", onRefused);
    // **قرار مينا**: المرفوض يفضل في الطابور بـ`lastError` — سند الفلوس ما يختفيش من البرنامج.
    const kept = readWrites("u1");
    expect(kept).toHaveLength(1);
    expect(kept[0]!.lastError).toContain("row-level security");
    expect(heard.join(" ")).toContain("row-level security");
  });

  it("a dead network keeps the move on the device and says nothing", async () => {
    const { writeOrQueue, readWrites } = await import("./write-queue");
    const heard: string[] = [];
    const onRefused = (e: Event) => heard.push(String((e as CustomEvent).detail?.message ?? ""));
    window.addEventListener("owrite-refused", onRefused);
    behaviour = "network";
    expect(await writeOrQueue(pay as never)).toBe("queued");
    await new Promise((r) => setTimeout(r, 10));
    window.removeEventListener("owrite-refused", onRefused);
    expect(readWrites("u1")).toHaveLength(1);
    expect(heard).toEqual([]);
  });
});
