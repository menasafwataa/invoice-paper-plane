import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * السند محلي أولًا — والمزامنة بعد كده.
 *
 * قرار مينا (١٨ ديسمبر): السيرفر ليه الشركات والمزامنة بس. يعني الحفظ = الصف اتكتب على الجهاز،
 * ورد السيرفر ما يقررش لو السند موجود. لو المزامنة فشلت، السند بيفضل بحالة «مش مترفع» — مش بيختفي.
 */
let paymentResult: unknown = {};
let paymentError: Error | null = null;

vi.mock("./data", () => ({
  savePayment: async (row: Record<string, unknown>) => {
    if (paymentError) throw paymentError;
    return { ...row, ...(paymentResult as object) };
  },
  NotAllowedError: class NotAllowedError extends Error {},
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));

import { clearOfflineMirror, readOfflineEntry, resetOfflineCacheForTests } from "./offline-cache";
import { paymentSyncOf } from "./local-payments";
import { partyBalanceMapOf } from "./pending";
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

const copyRows = async () =>
  (await readOfflineEntry<Array<{ id: string; party_id: string; amount: number }>>("payments", "u1")) ?? [];

beforeEach(async () => {
  localStorage.clear();
  // نسخة الجهاز مش في localStorage بس: الصفوف في IndexedDB والقراءة بترجع من كاش في الذاكرة.
  // `localStorage.clear()` لوحده كان بيسيب سند التست اللي فات، فتست «المزامنة فشلت» كان بيشوف
  // `s1` مع `s2` وبيفشل حسب ترتيب التشغيل. التنضيف هنا بيخلّي كل تست على نسخة نضيفة.
  resetOfflineCacheForTests();
  clearOfflineMirror("u1");
  // المسح نفسه asynchronous، والقراءة بتستنى المسح. من غير الانتظار ده، الكتابة الجديدة كانت
  // بتقرأ الصفوف القديمة قبل المسح وتكتبها تاني معاها — فسند التست اللي فات بيفضل موجود.
  await readOfflineEntry("payments", "u1");
  // **الفحص السريع مش في التست.** `writeOrQueue` بتجرب السيرفر في الخلفية بلا `await`، فسند التست
  // اللي فات كان ممكن يوصل بعد ما التست اللي بعده ينضّف النسخة — ويرجع يكتب نفسه فيها. كل تست هنا
  // بيجرّب الطابور نفسه (`flushWrites` بتيجي بالحالة اللي هو عايزها)، فالجهاز في التستات دي «بلا نت».
  Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
  localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: "c-1", branch_id: null }));
  localStorage.setItem("ocache-v2:last-user", "u1");
  paymentResult = {};
  paymentError = null;
});

describe("السند بيتحفظ على الجهاز قبل أي كلام مع السيرفر", () => {
  it("الصف موجود في نسخة الجهاز قبل المزامنة، وحالته «مستني»", async () => {
    await writeOrQueue(voucher("s1", "عميل تجريبي ١", 500) as never);
    const rows = await copyRows();
    expect(rows.map((r) => r.party_id)).toEqual(["s1"]);
    const queued = readWrites("u1")[0]!;
    expect(paymentSyncOf("u1", queued.clientId)?.sync).toBe("pending");
  });

  it("المزامنة فشلت: السند بيفضل ومكتوب عليه «مش مترفع» بسببه", async () => {
    await writeOrQueue(voucher("s2", "عميل تجريبي ٢", 700) as never);
    const clientId = readWrites("u1")[0]!.clientId;
    paymentError = Object.assign(new Error("new row violates row-level security"), { code: "42501" });
    await flushWrites("u1", () => true);
    // الصف لسه موجود، والحالة بقت «مش مترفع» بسبب
    expect((await copyRows()).map((r) => r.party_id)).toEqual(["s2"]);
    const state = paymentSyncOf("u1", clientId);
    expect(state?.sync).toBe("refused");
    expect(String(state?.error ?? "")).toContain("row-level security");
    // والطابور لسه شايله عشان المحاولة الجاية
    expect(readWrites("u1")).toHaveLength(1);
  });

  it("المزامنة نجحت: الحالة «مترفع» والسند مكانه", async () => {
    await writeOrQueue(voucher("s3", "مورد تالت", 300) as never);
    const clientId = readWrites("u1")[0]!.clientId;
    await flushWrites("u1", () => true);
    expect(paymentSyncOf("u1", clientId)?.sync).toBe("sent");
    expect((await copyRows()).map((r) => r.party_id)).toEqual(["s3"]);
  });

  it("سندين لموردين مختلفين + إعادة فتح: الاتنين موجودين", async () => {
    await writeOrQueue(voucher("s1", "عميل تجريبي ١", 500) as never);
    await writeOrQueue(voucher("s2", "عميل تجريبي ٢", 700) as never);
    paymentError = new Error("timeout");
    await flushWrites("u1", () => true);
    // «إعادة الفتح»: قراءة من التخزين مباشرة
    const rows = await copyRows();
    expect(rows.map((r) => r.party_id).sort()).toEqual(["s1", "s2"]);
  });
});

describe("الرصيد بيتحسب مرة واحدة", () => {
  it("نفس السند في الطابور وفي الصف المحلي ما بيتحسبش مرتين", () => {
    const pay = { id: "p1", party_type: "supplier" as const, party_id: "s1", party_name: "م", amount: 500, direction: "out" as const, created_at: "2026-12-18T00:00:00Z", notes: null, method: "نقدي", reference: null, branch_id: null };
    const base = {
      server: { rows: [], withOpening: true } as never,
      serverInvoices: [],
      serverPayments: [],
      customers: [],
      suppliers: [{ id: "s1", name: "م", opening_balance: 0 } as never],
      counts: null,
      writes: [],
    };
    const withQueueOnly = partyBalanceMapOf({ ...base, queue: [] } as never);
    const both = partyBalanceMapOf({
      ...base,
      queue: [],
      localPayments: [pay as never],
    } as never);
    // سند صرف لمورد: بيقلل اللي علينا بـ500 (voucherEffect)
    expect(both.map.get("supplier:s1")).toBe(-500);
    expect(withQueueOnly.map.get("supplier:s1")).toBe(0);
  });
});
