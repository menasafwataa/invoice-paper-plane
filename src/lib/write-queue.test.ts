import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: Array<{ fn: string; id?: string | undefined }> = [];
let behaviour: "ok" | "network" | "dup" | "refuse" | "gone" | "slow" = "ok";
// A save that is still in the air: the test decides when the server answers.
let slowGate: Promise<void> = Promise.resolve();
const act = async (fn: string, a: { id?: string }, clientId?: string) => {
  calls.push({ fn, id: a?.id ?? clientId });
  if (behaviour === "slow") {
    await slowGate;
    throw new Error("Failed to fetch");
  }
  if (behaviour === "network") throw new Error("Failed to fetch");
  if (behaviour === "dup") throw Object.assign(new Error("duplicate key value violates unique constraint payments_pkey"), { code: "23505" });
  if (behaviour === "refuse") throw Object.assign(new Error("new row violates row-level security"), { code: "42501" });
  if (behaviour === "gone") throw new Error("invoice not found");
};
vi.mock("./data", () => ({
  // The real save returns the row the server wrote; the queue carries it to the device.
  savePayment: async (a: { id?: string; amount?: number }) => {
    await act("payment", a);
    return { id: a.id ?? "srv-pay-1", amount: a.amount ?? 0, party_id: "c1" };
  },
  saveExpense: (a: { id?: string }) => act("expense", a),
  addAdvance: (a: { id?: string }) => act("advance", a),
  saveQuotation: (a: { id?: string }, c?: string) => act("quotation", a, c),
  upsertProduct: (_i: unknown, _p: unknown, c?: string) => act("product", {}, c),
  setProductStopped: (id: string) => act("product_stop", { id }),
  setProductQty: (id: string) => act("stock_count", { id }),
  // الجرد بقى بيسأل قبل التطبيق لو الحركة وصلت قبل كده (مراجعة ٣٥) — الموك لازم يعرّفها.
  stockCountLanded: async () => false,
  // الحركة الافتتاحية بتتكتب عن طريق نفس المسار اللي بيكتب سجل الحركات.
  saveStockMovement: async (m: { kind?: string; qty_after?: number }) => {
    calls.push({ fn: `stock_movement:${m.kind}:${m.qty_after}` });
    return undefined;
  },
  updatePayment: (id: string) => act("payment_update", { id }),
  deleteRow: (_t: string, id: string) => act("payment_delete", { id }),
  NotAllowedError: class NotAllowedError extends Error {},
  upsertParty: (_k: unknown, _i: unknown, _p: unknown, c?: string) => act("party", {}, c),
  addVisit: (_a: { customer_id: string | null }, c?: string) => act("visit", {}, c),
  deleteInvoice: (id: string) => act("invoice_delete", { id }),
  updateExpense: (id: string) => act("expense_update", { id }),
  collectCheque: (_c: { id: string }, paymentId?: string) => act("cheque_collect", paymentId ? { id: paymentId } : {}),
  returnCheque: (c: { id: string }) => act("cheque_return", { id: c.id }),
  deleteCheque: (c: { id: string }) => act("cheque_delete", { id: c.id }),
  uploadReceipt: async () => "u1/receipt.jpg",
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }) } } }));
// The device remembers who was signed in last; that is what an offline save falls back to.
vi.mock("./offline-cache", async () => {
  const actual = await vi.importActual<typeof import("./offline-cache")>("./offline-cache");
  return {
    ...actual,
    lastUserId: async () => "u1",
    // The device copy is written through these two; the test reads what was written.
    readOfflineEntry: vi.fn(async () => [] as unknown[]),
    writeOfflineEntry: vi.fn(async () => undefined),
  };
});

import { writeOfflineEntry } from "./offline-cache";
import { dropQueuedProduct, dropWrite, flushWrites, readWrites, replaceQueuedProduct, retryWrite, writeOrQueue, type QueuedWrite } from "./write-queue";

const pay = { op: "payment" as const, args: { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 50, notes: null } };

describe("write queue", () => {
  beforeEach(() => {
    localStorage.clear();
    calls.length = 0;
    behaviour = "ok";
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  it("keeps the invoice a voucher was paid against when it waits on the device", async () => {
    behaviour = "network";
    expect(await writeOrQueue({ op: "payment", args: { ...pay.args, invoice_id: "inv-9" } })).toBe("queued");
    // The link travels with the voucher: the queued row carries it, so the server writes it later.
    expect((readWrites("u1")[0]!.args as { invoice_id?: string }).invoice_id).toBe("inv-9");
  });

  it("throws away a write the server keeps refusing, so it stops counting in the balances", async () => {
    behaviour = "network";
    expect(await writeOrQueue(pay)).toBe("queued");
    behaviour = "refuse";
    const r = await flushWrites("u1", () => true);
    expect(r.remaining).toBe(1);
    expect(readWrites("u1")[0]!.lastError).toBeTruthy();
    // **الشيل بسبب** (٢٧ ديسمبر ٢٠٢٦): الحارس مش بيمنع شيل صف رفضه السيرفر — بس الشيل بقى لازم
    // يقول ليه (ده المستخدم اللي شايف الرفض وداس «امسح»)، مش شيل ساكت في نص دورة.
    expect(dropWrite("u1", readWrites("u1")[0]!.qid, "user-delete")).toBe(true);
    expect(readWrites("u1")).toHaveLength(0);
    // Dropping something that is already gone is not an error.
    expect(dropWrite("u1", "W-nope")).toBe(false);
  });

  /**
   * #17 (٢٠ ديسمبر ٢٠٢٦): أي رفض في المزامنة ⇒ الحركة تفضل في الطابور، والسبب عليها، والمستخدم
   * يشوفها — ورفض دائم ما يعيدش المحاولة لوحده (دوامة تجميد)، لكن يبقى ليه «جرّب تاني».
   */
  describe("رفض المزامنة: الحركة تفضل، والرفض الدائم ما بيدورش لوحده", () => {
    it("رفض دائم: الحركة تفضل بالسبب، وما بتتبعتش تاني لوحدها", async () => {
      behaviour = "network";
      expect(await writeOrQueue(pay)).toBe("queued");
      behaviour = "refuse";
      const first = await flushWrites("u1", () => true);
      expect(first.remaining).toBe(1);
      const kept = readWrites("u1")[0]!;
      expect(kept.refused).toBeTruthy();
      expect(kept.stuck).toBe(true);
      expect(kept.lastError).toBeTruthy();
      const attemptsAfterFirst = calls.length;

      // دورة تانية بعد دقيقتين: مفيش محاولة جديدة (رفض دائم = مفيش إعادة محاولة تلقائية).
      const now = Date.now();
      const spy = vi.spyOn(Date, "now").mockReturnValue(now + 120_000);
      try {
        await flushWrites("u1", () => true);
      } finally {
        spy.mockRestore();
      }
      expect(calls.length).toBe(attemptsAfterFirst);
      expect(readWrites("u1")).toHaveLength(1);
    });

    it("«جرّب تاني» بترجّع الحركة المرفوضة للطابور وبتتبعت", async () => {
      behaviour = "network";
      await writeOrQueue(pay);
      behaviour = "refuse";
      await flushWrites("u1", () => true);
      const qid = readWrites("u1")[0]!.qid;
      expect(readWrites("u1")[0]!.refused).toBeTruthy();

      expect(retryWrite("u1", qid)).toBe(true);
      expect(readWrites("u1")[0]!.refused).toBeUndefined();
      expect(readWrites("u1")[0]!.attempts).toBe(0);

      behaviour = "ok";
      const r = await flushWrites("u1", () => true);
      expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
    });

    it("رفض مؤقت (شبكة): الحركة تفضل وتتبعت لوحدها لما النت يرجع", async () => {
      behaviour = "network";
      await writeOrQueue(pay);
      const r = await flushWrites("u1", () => true);
      expect(r.remaining).toBe(1);
      expect(readWrites("u1")[0]!.refused).toBeUndefined();

      behaviour = "ok";
      const now = Date.now();
      const spy = vi.spyOn(Date, "now").mockReturnValue(now + 10 * 60_000);
      let sent: Awaited<ReturnType<typeof flushWrites>>;
      try {
        sent = await flushWrites("u1", () => true);
      } finally {
        spy.mockRestore();
      }
      expect(sent).toEqual({ sent: 1, failed: 0, remaining: 0 });
      expect(readWrites("u1")).toHaveLength(0);
    });

    it("نجاح: الحركة بتتشال زي ما هي", async () => {
      behaviour = "network";
      await writeOrQueue(pay);
      behaviour = "ok";
      const r = await flushWrites("u1", () => true);
      expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
      expect(readWrites("u1")).toHaveLength(0);
    });
  });

  it("a cheque collected with no signal pays once, with the id made on the device", async () => {
    const cheque = {
      id: "ch1", customer_id: "c1", customer_name: "ع", amount: 700, cheque_number: "123",
      bank: null, due_date: "2026-12-20", status: "pending" as const, notes: null,
      created_at: "2026-12-01T00:00:00Z",
    };
    behaviour = "network";
    expect(await writeOrQueue({ op: "cheque_collect", args: { cheque, paymentId: "pay-1" } })).toBe("queued");
    // مفيش محاولة خلفية: الحركة على الجهاز بس لحد ما الدورة تشتغل.
    await Promise.resolve();
    expect(calls).toHaveLength(0);
    expect(readWrites("u1")).toHaveLength(1);
    behaviour = "ok";
    expect(await flushWrites("u1", () => true)).toEqual({ sent: 1, failed: 0, remaining: 0 });
    // الوصل بياخد المعرّف اللي اتعمل على الجهاز — **مرة واحدة**: الصف واحد، مش وصلين.
    expect(calls.map((c) => c.id)).toEqual(["pay-1"]);
    expect(readWrites("u1")).toHaveLength(0);
  });

  // **العقد**: الحفظ على الجهاز أولًا والمسار ما بيستناش الشبكة، والطابور هو المُرسِل الوحيد
  // (قرار ١٩ ديسمبر ٢٠٢٦). قبل كده كان فيه «محاولة خلفية» بتشتغل بالتوازي مع الدورة: الحركة
  // الواحدة كانت بتوصل السيرفر مرتين، ولو المحاولة سبقت الدورة كانت السجل بتمسح قبل ما الدورة تعرف
  // إن الحركة وصلت. اللي ما بيتغيّرش: الشاشة ما بتستناش، والحركة على الجهاز.
  it("is on the device at once and waits on nothing, even when online", async () => {
    expect(await writeOrQueue(pay)).toBe("queued");
    // الحركة على الجهاز، ومحاولة واحدة بس على السيرفر — الدورة.
    expect(readWrites("u1")).toHaveLength(1);
    expect(calls).toHaveLength(0);
    await flushWrites("u1", () => true).catch(() => undefined);
    await Promise.resolve();
    expect(calls).toHaveLength(1);
    expect(readWrites("u1")).toHaveLength(0);
  });

  it("parks the write when the connection is down and sends it with the same id later", async () => {
    behaviour = "network";
    expect(await writeOrQueue(pay)).toBe("queued");
    const q = readWrites("u1");
    expect(q).toHaveLength(1);
    behaviour = "ok";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
    expect(calls[calls.length - 1]!.id).toBe(q[0]!.clientId);
  });

  it("an answer lost after the server saved it does not make a second row", async () => {
    behaviour = "network";
    await writeOrQueue(pay);
    behaviour = "dup";
    const r = await flushWrites("u1", () => true);
    expect(r.remaining).toBe(0);
    expect(r.sent).toBe(1);
  });

  it("صنف جديد بكمية بيكتب حركة افتتاحية معاه (مش رصيد صامت)", async () => {
    calls.length = 0;
    expect(await writeOrQueue({ op: "product", args: { id: null, payload: { name: "جديد", qty: 7 } as never, qtyBefore: null } })).toBe("queued");
    const r = await flushWrites("u1", () => true);
    expect(r.sent).toBe(1);
    expect(calls.some((c) => c.fn === "stock_movement:opening:7")).toBe(true);
  });

  it("تعديل صنف موجود ما بيكتبش حركة كمية (الرصيد ما بيتغيّرش من شاشة الأصناف)", async () => {
    calls.length = 0;
    expect(await writeOrQueue({ op: "product", args: { id: "prod-9", payload: { name: "قديم", qty: 99 } as never, qtyBefore: 3 } })).toBe("queued");
    const r = await flushWrites("u1", () => true);
    expect(r.sent).toBe(1);
    expect(calls.some((c) => c.fn.startsWith("stock_movement"))).toBe(false);
  });

  it("a count typed while the pass before it is still in the air stays on the device", async () => {
    let open: () => void = () => {};
    slowGate = new Promise<void>((r) => { open = r; });
    behaviour = "slow";
    expect(await writeOrQueue({ op: "stock_count", args: { id: "prod-0", qty: 5, base: 1 } })).toBe("queued");
    const pass = flushWrites("u1", () => true);
    // The first count is on its way to the server, and the next row is counted behind it.
    await new Promise((r) => setTimeout(r, 0));
    expect(await writeOrQueue({ op: "stock_count", args: { id: "prod-1", qty: 3, base: 2 } })).toBe("queued");
    open();
    const r = await pass;
    // The link drops on the first one: both counts are still on the device, and neither went back.
    expect(readWrites("u1").map((w) => (w as Extract<QueuedWrite, { op: "stock_count" }>).args.id)).toEqual(["prod-0", "prod-1"]);
    expect(r.remaining).toBe(2);
  });

  // **الرفض بيظهر في وقته**: الحركة بتتشال من الطابور (ما تعيدش المحاولة على الفاضي) والسبب
  // بيطلع على الشاشة من غير ما يستنى دورة الطابور.
  it("a real refusal comes back at once and stays in the queue with its reason", async () => {
    behaviour = "refuse";
    const heard: string[] = [];
    const onRefused = (e: Event) => heard.push(String((e as CustomEvent).detail?.message ?? ""));
    window.addEventListener("owrite-refused", onRefused);
    expect(await writeOrQueue(pay)).toBe("queued");
    await flushWrites("u1", () => true).catch(() => undefined);
    window.removeEventListener("owrite-refused", onRefused);
    // **قرار مينا**: السند المرفوض ما يختفيش من البرنامج — يفضل في الطابور ومكتوب عليه السبب.
    const kept = readWrites("u1");
    expect(kept).toHaveLength(1);
    expect(kept[0]!.lastError).toContain("row-level security");
    expect(heard.join(" ")).toContain("row-level security");
  });

  it("a refused queued write stays with its error and does not block the next one", async () => {
    behaviour = "network";
    await writeOrQueue(pay);
    await writeOrQueue({ op: "expense", args: { description: "x", category: "عام", amount: 5 } as never });
    behaviour = "refuse";
    const r = await flushWrites("u1", () => true);
    expect(r.failed).toBe(2);
    expect(readWrites("u1")[0]!.lastError).toBeTruthy();
  });

  it("a voucher edit and delete made offline are sent later against the same row, once each", async () => {
    behaviour = "network";
    expect(await writeOrQueue({ op: "payment_update", args: { id: "p1", patch: { amount: 70 } } })).toBe("queued");
    expect(await writeOrQueue({ op: "payment_delete", args: { id: "p2" } })).toBe("queued");
    behaviour = "ok";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 2, failed: 0, remaining: 0 });
    expect(calls.filter((c) => c.fn === "payment_update" || c.fn === "payment_delete").slice(-2).map((c) => c.id)).toEqual(["p1", "p2"]);
  });

  it("stopping an item with no connection waits on the device and is sent once", async () => {
    behaviour = "network";
    expect(await writeOrQueue({ op: "product_stop", args: { id: "p9", stoppedAt: "2026-12-07T01:00:00.000Z" } })).toBe("queued");
    expect(readWrites("u1")).toHaveLength(1);
    behaviour = "ok";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
    expect(calls[calls.length - 1]).toEqual({ fn: "product_stop", id: "p9" });
  });

  it("keeps a visit recorded with no connection and sends it with the same id", async () => {
    behaviour = "network";
    expect(await writeOrQueue({ op: "visit", args: { customer_id: "c1", customer_name: "أحمد", note: null } })).toBe("queued");
    const q = readWrites("u1");
    expect(q).toHaveLength(1);
    behaviour = "ok";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
    expect(calls[calls.length - 1]!.id).toBe(q[0]!.clientId);
  });

  it("a delete whose answer was lost is done, not retried forever", async () => {
    behaviour = "network";
    await writeOrQueue({ op: "invoice_delete", args: { id: "i1" } });
    behaviour = "gone";
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
  });

  it("queues an item typed offline even when the auth call itself fails", async () => {
    const { supabase } = await import("@/integrations/supabase/client");
    const real = supabase.auth.getSession;
    (supabase.auth as unknown as { getSession: () => Promise<never> }).getSession = async () => {
      throw new Error("Failed to fetch");
    };
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    const payload = { name: "شاي", code: null, unit: "قطعة", cost_price: 10, sale_price: 15, qty: 3, min_qty: 0, unit2_name: null, unit2_factor: null, unit2_price: null };
    expect(await writeOrQueue({ op: "product", args: { id: null, payload } })).toBe("queued");
    (supabase.auth as unknown as { getSession: typeof real }).getSession = real;
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    const q = readWrites("u1");
    expect(q).toHaveLength(1);
    expect(q[0]!.op).toBe("product");
    const r = await flushWrites("u1", () => true);
    expect(r).toEqual({ sent: 1, failed: 0, remaining: 0 });
    // Replayed under the id it was queued with, so the row the list showed is the row that lands.
    // (البحث بالاسم لأن بعد حفظ الصنف بقى بيتسجل معاه سطر حركة افتتاحية، فمش آخر نداء.)
    expect(calls.find((c) => c.fn === "product")!.id).toBe(q[0]!.clientId);
  });

  it("corrects a queued item in place instead of queueing a change to a row the server has not got", async () => {
    behaviour = "network";
    const first = { name: "شاي", code: null, unit: "قطعة", cost_price: 10, sale_price: 15, qty: 3, min_qty: 0, unit2_name: null, unit2_factor: null, unit2_price: null };
    await writeOrQueue({ op: "product", args: { id: null, payload: first } });
    const id = readWrites("u1")[0]!.clientId;
    expect(replaceQueuedProduct("u1", id, { ...first, name: "شاي فتلة", sale_price: 18 })).toBe(true);
    const q = readWrites("u1");
    expect(q).toHaveLength(1);
    expect((q[0] as { args: { payload: { name: string } } }).args.payload.name).toBe("شاي فتلة");
    expect(q[0]!.clientId).toBe(id);
  });

  it("deletes an item that never went by dropping its queued write", async () => {
    behaviour = "network";
    await writeOrQueue({ op: "product", args: { id: null, payload: { name: "شاي" } as never } });
    const id = readWrites("u1")[0]!.clientId;
    expect(dropQueuedProduct("u1", id)).toBe(true);
    expect(readWrites("u1")).toHaveLength(0);
  });

  it("puts the voucher the server wrote in the copy kept on the device", async () => {
    // The copy on the device is what the account statement reads with no signal. A voucher that
    // landed but was never put in that copy left the statement working out the balance without it.
    behaviour = "network";
    await writeOrQueue(pay);
    const queued = readWrites("u1")[0]!;
    behaviour = "ok";
    await flushWrites("u1", () => true);
    const call = vi.mocked(writeOfflineEntry).mock.calls.at(-1)!;
    expect(call[0]).toBe("u1");
    expect(call[1]).toBe("payments");
    expect((call[2].data as Array<{ id?: string }>)[0]!.id).toBe(queued.clientId);
    expect(readWrites("u1")).toHaveLength(0);
  });

  it("a refused expense delete stays queued with its reason", async () => {
    behaviour = "network";
    await writeOrQueue({ op: "expense_delete", args: { id: "e1" } });
    behaviour = "refuse";
    const r = await flushWrites("u1", () => true);
    expect(r.failed).toBe(1);
    expect(readWrites("u1")[0]!.lastError).toContain("row-level security");
  });
});

/**
 * حدث الطابور مرة واحدة في الدورة (٢٠ ديسمبر ٢٠٢٦).
 *
 * كل حدث `oqueue-change` بيعيد بناء أرصدة كل العملاء على الخيط الرئيسي في كل شاشة مفتوحة. الدورة
 * كانت بتكتب الطابور مرة لكل مستند وبتطلق حدث لكل كتابة: عشرة سندات = عشرة إعادات حساب جوه دورة
 * واحدة. بقى حدث واحد في آخر الدورة — والمستمعين بيقروا الحالة النهائية زي ما هي.
 */
describe("عدد أحداث oqueue-change في الدورة", () => {
  const countEvents = async (run: () => Promise<unknown>) => {
    let events = 0;
    const on = () => {
      events++;
    };
    window.addEventListener("oqueue-change", on);
    try {
      await run();
    } finally {
      window.removeEventListener("oqueue-change", on);
    }
    return events;
  };

  it("عشرة سندات في دورة واحدة = حدث واحد", async () => {
    localStorage.clear();
    calls.length = 0;
    behaviour = "network";
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    for (let i = 0; i < 10; i++) await writeOrQueue({ op: "payment", args: { ...pay.args, amount: 50 + i } });
    behaviour = "ok";
    let sent = 0;
    const events = await countEvents(async () => {
      sent = (await flushWrites("u1", () => true)).sent;
    });
    expect(sent).toBe(10);
    expect(events).toBe(1);
    expect(readWrites("u1")).toHaveLength(0);
  });

  it("دورة ما غيّرتش حاجة = صفر أحداث", async () => {
    localStorage.clear();
    calls.length = 0;
    behaviour = "network";
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    await writeOrQueue(pay);
    behaviour = "refuse";
    await flushWrites("u1", () => true);
    // السند مرفوض وله مهلة، فالدورة اللي بعدها مابتحاولش فيه ومابتكتبش حاجة.
    const events = await countEvents(async () => {
      await flushWrites("u1", () => true);
    });
    expect(events).toBe(0);
  });
});
