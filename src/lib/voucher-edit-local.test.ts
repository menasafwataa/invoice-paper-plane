import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));

vi.mock("./auth-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("./auth-session")>();
  return { ...real, storedUserId: () => "u-voucher-edit" };
});

import { setLocalOnly } from "./local-only";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";
import { rememberLocalPayment } from "./local-payments";
import { readWrites, writeOrQueue } from "./write-queue";

/**
 * **تعديل السند بيتكتب على الجهاز في الوضع المحلي** (٢٧ ديسمبر ٢٠٢٦).
 *
 * عيب مينا: كشف `محمود عليان` طبع 123,378.00 والرصيد قال 124,462.36. السبب: `payment_update` فضل
 * في `_pending.writes` سبع أيام (الوضع المحلي مفيش إرسال)، فالكشف/التصدير شافوا المبلغ المعدّل
 * والرصيد شاف الصف القديم. القاعدة: التعديل بيتطبّق على مخزن الجهاز فورًا وما يدخلش الطابور.
 */
const uid = "u-voucher-edit";
const payment = {
  id: "pay-1",
  party_type: "supplier",
  party_id: "s1",
  party_name: "مورد",
  amount: 2937.27,
  direction: "out",
  method: "شيك",
  reference: "تظبيط حساب",
  notes: null,
  created_at: "2026-12-17T22:27:52.000Z",
} as never;

beforeEach(async () => {
  localStorage.clear();
  resetOfflineCacheForTests();
  setLocalOnly(true);
  localStorage.setItem("ocache-v2:last-user", uid);
  await rememberLocalPayment(uid, payment);
});

describe("تعديل سند في الوضع المحلي", () => {
  it("الصف على الجهاز بيتغيّر فورًا، وما بيدخلش الطابور", async () => {
    const result = await writeOrQueue({
      op: "payment_update",
      args: { id: "pay-1", patch: { amount: 4021.63 } },
    });
    expect(result).toBe("saved");
    const rows = (await readOfflineEntry("payments", uid)) as Array<{ id: string; amount: number }> | undefined;
    expect(rows?.find((r) => r.id === "pay-1")?.amount).toBe(4021.63);
    expect(readWrites(uid).some((w) => w.op === "payment_update")).toBe(false);
  });
});
