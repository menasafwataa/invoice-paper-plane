import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: null } }) },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    rpc: async () => ({ data: null, error: null }),
  },
}));

const UID = "u-queued-edit";
vi.mock("./auth-session", async (importOriginal) => {
  const real = await importOriginal<typeof import("./auth-session")>();
  return { ...real, storedUserId: () => UID };
});

import { setLocalOnly } from "./local-only";
import { readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";
import { rememberLocalPayment } from "./local-payments";
import { readAll } from "./read-all";
import { writeOrQueue } from "./write-queue";

/**
 * **تعديل سند لسه في الطابور: كل قراءة بتشوفه** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * على جهاز مينا تعديل `payment_update` على السند `S-66693` (7,482.72 ← 9,576.18) عاش سبع أيام في
 * `_pending.writes`. التصدير والكشف بيقروا بعد تطبيق الطابور (4,021.63)، والرصيد كان بيقرا الصف
 * (2,937.27): كشف 123,378.00 ورصيد 124,462.36 لنفس المورد.
 *
 * القاعدة: `readAll("payments")` — اللي كل الأرقام بتقرا منه — بتطبّق تعديلات الطابور عند القراءة.
 * **مفيش كتابة على أي صف مخزّن**: الصف على الجهاز يفضل زي ما هو، والطابور يفضل زي ما هو.
 */
const row = {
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
  await rememberLocalPayment(UID, row);
});

describe("تعديل سند في الطابور", () => {
  it("readAll(\"payments\") بيرجّع المبلغ المعدّل", async () => {
    await writeOrQueue({ op: "payment_update", args: { id: "pay-1", patch: { amount: 4021.63 } } });
    const rows = (await readAll("payments")) as Array<{ id: string; amount: number }>;
    expect(rows.find((r) => r.id === "pay-1")?.amount).toBe(4021.63);
  });

  it("الصف المخزّن نفسه ما اتغيّرش (التطبيق عند القراءة بس)", async () => {
    await writeOrQueue({ op: "payment_update", args: { id: "pay-1", patch: { amount: 4021.63 } } });
    const stored = (await readOfflineEntry("payments", UID)) as Array<{ id: string; amount: number }> | undefined;
    expect(stored?.find((r) => r.id === "pay-1")?.amount).toBe(2937.27);
  });
});
