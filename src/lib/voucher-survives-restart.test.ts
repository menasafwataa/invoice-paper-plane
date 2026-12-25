import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * سند قبض لازم يفضل موجود بعد «إعادة فتح» البرنامج — من التخزين المحلي نفسه، مش من الذاكرة.
 *
 * بلاغ مينا (١٨ ديسمبر): السند بيتعمل والرصيد بيتغيّر، وبعد ما يقفل ويفتح السند مش بيبان في شاشة
 * «السندات». الاختبار ده بيمشي على السلسلة الحقيقية: `writeOrQueue` → `flushWrites` → الحفظ في نسخة
 * الجهاز → قراءة من التخزين (زي ما إعادة الفتح بتعمل)، من غير أي mock للتخزين.
 */
const landed: Array<Record<string, unknown>> = [];

vi.mock("./data", () => ({
  savePayment: async (row: Record<string, unknown>) => {
    landed.push(row);
    return { ...row, id: row["id"], created_at: "2026-12-18T00:10:00Z" };
  },
  NotAllowedError: class NotAllowedError extends Error {},
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));

import { readOfflineEntry } from "./offline-cache";
import { flushWrites, readWrites, writeOrQueue } from "./write-queue";

const voucher = (id: string, name: string, amount: number) => ({
  op: "payment" as const,
  args: {
    party_type: "supplier" as const,
    party_id: id,
    party_name: name,
    amount,
    direction: "out" as const,
    notes: null,
    method: "نقدي",
    reference: null,
    group_id: null,
    invoice_id: null,
  },
});

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: "c-1", branch_id: null }));
  localStorage.setItem("ocache-v2:last-user", "u1");
  landed.length = 0;
});

describe("السند بيفضل بعد إعادة الفتح", () => {
  it("سندين لموردين مختلفين بيتكتبوا في نسخة الجهاز اللي إعادة الفتح بتقراها", async () => {
    await writeOrQueue(voucher("s1", "عميل تجريبي ١", 500) as never);
    await writeOrQueue(voucher("s2", "عميل تجريبي ٢", 700) as never);
    const r = await flushWrites("u1", () => true);
    expect(r.sent).toBe(2);
    expect(readWrites("u1")).toHaveLength(0);

    // «إعادة الفتح»: قراءة من التخزين مباشرة — نفس المسار اللي الـhydration بيستخدمه.
    const copy = await readOfflineEntry<Array<{ party_id: string; amount: number }>>("payments", "u1");
    expect(copy).toBeTruthy();
    expect((copy ?? []).map((x) => x.party_id).sort()).toEqual(["s1", "s2"]);
    expect((copy ?? []).map((x) => Number(x.amount)).sort((a, b) => a - b)).toEqual([500, 700]);
  });
});
