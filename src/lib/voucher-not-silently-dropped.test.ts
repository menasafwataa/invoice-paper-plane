import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * السند ما يتمسحش من الطابور كأنه اتسجل وهو مش موجود على السيرفر.
 *
 * بلاغ مينا (١٨ ديسمبر): السند بيتعمل، الرصيد بيتغيّر، وبعد إعادة الفتح السند مش بيبان في «السندات».
 * التحليل: السجل كان بيتشال من الطابور بمجرد ما `savePayment` ما يرميش خطأ — حتى لو السيرفر ما
 * رجّعش الصف (صلاحية قراءة بعد الكتابة) أو رفض بمفتاح مكرر لصف مش موجود. النتيجة: السند يختفي من
 * البرنامج بالكامل، ومفيش أي أثر يقول إنه ضاع.
 */
let paymentResult: unknown = { id: "p1" };
let duplicateError: { code: string; message: string } | null = null;
let rowOnServer = false;

vi.mock("./data", () => ({
  savePayment: async () => {
    if (duplicateError) throw duplicateError;
    return paymentResult;
  },
  NotAllowedError: class NotAllowedError extends Error {},
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) },
    from: () => ({
      select: () => ({ eq: () => ({ limit: async () => ({ data: rowOnServer ? [{ id: "x" }] : [] }) }) }),
    }),
  },
}));

import { flushWrites, readWrites, writeOrQueue } from "./write-queue";

const pay = {
  op: "payment" as const,
  args: { party_type: "supplier" as const, party_id: "s1", party_name: "عميل تجريبي ١", amount: 500, direction: "out" as const, notes: null, method: "نقدي", reference: null, group_id: null, invoice_id: null },
};

beforeEach(() => {
  localStorage.clear();
  paymentResult = { id: "p1" };
  duplicateError = null;
  rowOnServer = false;
});

describe("السند ما يضيعش بصمت", () => {
  it("لو السيرفر ما رجّعش الصف، السجل يفضل في الطابور بسببه", async () => {
    paymentResult = undefined;
    await writeOrQueue(pay as never);
    const r = await flushWrites("u1", () => true);
    expect(r.sent).toBe(0);
    expect(r.failed).toBe(1);
    const left = readWrites("u1");
    expect(left).toHaveLength(1);
    expect(String(left[0]!.lastError ?? "")).toContain("ما رجّعش السند");
  });

  it("رفض «متسجل قبل كده» ما بيشالشش غير لما نتأكد إن الصف موجود فعلًا", async () => {
    duplicateError = { code: "23505", message: "duplicate key value violates unique constraint" };
    rowOnServer = false;
    await writeOrQueue(pay as never);
    const r = await flushWrites("u1", () => true);
    // مش موجود على السيرفر: السجل يفضل، ومفيش «sent»
    expect(r.sent).toBe(0);
    expect(readWrites("u1")).toHaveLength(1);
  });

  it("ولو الصف موجود فعلًا، السجل بيتشال زي الأول (مش تكرار)", async () => {
    duplicateError = { code: "23505", message: "duplicate key value violates unique constraint" };
    rowOnServer = true;
    await writeOrQueue(pay as never);
    const r = await flushWrites("u1", () => true);
    expect(r.sent).toBe(1);
    expect(readWrites("u1")).toHaveLength(0);
  });
});
