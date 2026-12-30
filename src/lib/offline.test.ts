import { cacheScope } from "./scope";
import type { InvoiceItem } from "./types";
import { beforeEach, describe, expect, it } from "vitest";
import { dropQueuedEdit, enqueueInvoice, enqueueInvoiceUpdate, flushQueue, isDeleted, MAX_SEND_FAILURES, parseQueue, RETRY_MAX_MS, readDeleted, readQueue, removeQueued, retryQueued } from "./offline-queue";
import { markPrinted, numberChangeFor, readNumberChanges, staleNumberNotice } from "./number-changes";
import { LINES_MIRROR_DAYS, purchasePricesFromDevice, warmLinesMirror } from "./data";
import { readLinesMirror, saveLinesFromQuery, writeLinesMirror } from "./offline-cache";
import { offlineLastUserStorageKey, offlineStorageKey, parseSnapshot, serializeSnapshot, servedCopiesSnapshot, subscribeServedCopies, withOfflineFallback } from "./offline-cache";
import { vi } from "vitest";
import type { NewInvoice } from "./data";

/**
 * الشبكة في التست: سطر واحد قديم (٤٠٠ يوم) لأي قراءة.
 *
 * «نسخة ٣٠ يوم بتتوسّع» كانت بتفشل لأن `warmLinesMirror` بتحاول تقرا من السيرفر ومفيش شبكة في
 * بيئة التست، فبتقف لحد مهلة التست (٥ ثواني). الستَب بيردّ سطر واحد، والتوسيع بيحصل فعلاً.
 */
vi.mock("@/integrations/supabase/client", () => {
  const row = {
    id: "i-old",
    invoice_type: "cash_sale",
    party_name: "x",
    created_at: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString(),
    invoice_items: [],
  };
  const result = { data: [row], error: null, count: 1 };
  // سطر أو لا سطر: التست بيحدد الإجابة عبر `globalThis`.
  const answer = () => ((globalThis as { __rows?: unknown[] }).__rows ?? [row]);
  // أي ميثود على الـbuilder بترجّع الـbuilder نفسه، والقراءة بتحل بالصف — ده نفس شكل PostgREST.
  const builder: Record<string, unknown> = {};
  const chain = new Proxy(builder, {
    get: (target, prop) => {
      if (prop === "then") return (resolve: (v: unknown) => unknown) => Promise.resolve({ ...result, data: answer() }).then(resolve);
      if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve({ data: answer()[0] ?? null, error: null, count: answer().length });
      if (typeof prop === "symbol") return undefined;
      return () => chain;
    },
  });
  return {
    supabase: {
      from: () => chain,
      rpc: async () => ({ data: null, error: null }),
      auth: {
        getSession: async () => ({ data: { session: { user: { id: "u1" } } } }),
        getUser: async () => ({ data: { user: { id: "u1" } } }),
      },
    },
  };
});


/**
 * **البنود جزء من الفاتورة** (٣٠ ديسمبر ٢٠٢٦): حارس ٢٦ ديسمبر بيرفض أي فاتورة إجماليها > ٠ ومفيهاش
 * بنود (`InvoiceWithoutItemsError`)، وحارس ٢٨ ديسمبر بيرفض بنود مجموعها ≠ `subtotal`. التستات دي
 * بتقيس **الطابور** مش الفاتورة، فبنتها بإجمالي ١ وبند ١ — والحارس بيفضل شغال زي ما هو.
 */
const line = (total: number): InvoiceItem[] => [
  { id: `l-${total}`, invoice_id: "", product_id: "p1", product_name: "صنف", unit: "قطعة", qty: 1, price: total, total },
] as InvoiceItem[];
const inv = (total: number): NewInvoice => ({ invoice_type: "cash_sale", party_id: null, party_name: "x", subtotal: total, discount: 0, total, paid_amount: total, notes: null });

describe("offline queue", () => {
  beforeEach(() => {
    localStorage.clear();
    // The lines copy is only trusted in a known company and epoch: the device has both here.
    localStorage.setItem("scope-v1:u1", JSON.stringify({ company_id: "c-test", branch_id: null }));
    localStorage.setItem("ocache-v2:epoch:u1", "e-test");
  });

  it("keeps entries per user and in order", () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    enqueueInvoice("u1", inv(2), line(2), 2000);
    enqueueInvoice("u2", inv(3), line(3), 3000);
    expect(readQueue("u1").map((q) => q.invoice.total)).toEqual([1, 2]);
    expect(readQueue("u2")).toHaveLength(1);
  });

  it("flushes oldest first and empties the queue", async () => {
    enqueueInvoice("u1", inv(2), line(2), 2000);
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const order: number[] = [];
    const r = await flushQueue("u1", async (i) => void order.push(i.total), () => true);
    expect(order).toEqual([1, 2]);
    expect(r).toEqual({ sent: 2, updated: 0, failed: 0, waiting: 0, repaired: 0, stuck: 0, remaining: 0 });
  });

  it("keeps a failed entry with its error and continues", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    enqueueInvoice("u1", inv(2), line(2), 2000);
    const r = await flushQueue("u1", async (i) => { if (i.total === 1) throw new Error("rejected"); }, () => true);
    expect(r).toEqual({ sent: 1, updated: 0, failed: 1, waiting: 0, repaired: 0, stuck: 0, remaining: 1 });
    const left = readQueue("u1");
    expect(left[0]!.attempts).toBe(1);
    expect(left[0]!.lastError).toBe("فشل الإرسال — بيحاول تاني لوحده");
    // The server's own words are kept beside the Arabic line, so a repeat can be read out.
    expect(left[0]!.lastErrorRaw).toBe("rejected");
  });

  it("a lost connection is not a refusal: the invoice waits with nothing shown as wrong", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    enqueueInvoice("u1", inv(2), line(2), 2000);
    const r = await flushQueue("u1", async () => { throw new TypeError("Failed to fetch"); }, () => true);
    expect(r).toMatchObject({ sent: 0, failed: 0, waiting: 1, repaired: 0, remaining: 2 });
    expect(readQueue("u1").every((q) => !q.lastError)).toBe(true);
  });

  it("a device number the server refuses is dropped and the invoice goes again right away", async () => {
    const number = "CS-10640";
    enqueueInvoice("u1", { ...inv(5), number }, line(5), 1000);
    const seen: (string | undefined)[] = [];
    const send = async (i: NewInvoice) => {
      seen.push(i.number);
      if (i.number) throw new Error("invoice number is not in your reserved range");
    };
    // With no fresh number to hand, the device number is dropped and the server numbers it itself.
    const r = await flushQueue("u1", send, () => true);
    expect(r).toMatchObject({ sent: 1, failed: 0, waiting: 0, repaired: 1, remaining: 0 });
    expect(seen).toEqual([number, undefined]);
  });

  it("a real refusal keeps a reason he can act on", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const r = await flushQueue("u1", async () => { throw new Error("invalid paid amount"); }, () => true);
    expect(r.failed).toBe(1);
    expect(readQueue("u1")[0]!.lastError).toBe("المدفوع أكبر من إجمالي الفاتورة");
  });

  it("does nothing while offline", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const r = await flushQueue("u1", async () => { throw new Error("no"); }, () => false);
    expect(r).toEqual({ sent: 0, updated: 0, failed: 0, waiting: 0, repaired: 0, stuck: 0, remaining: 1 });
  });

  it("the purchase-price lookup reads the device copy instead of saying there are none", async () => {
    const rows = [
      { id: "p1", invoice_type: "purchase", party_name: "مورد أ", created_at: "2026-12-01T10:00:00.000Z", invoice_items: [{ id: "l1", product_name: "سلك 2 مم", unit: "لفة", qty: 5, price: 320 }] },
      { id: "s1", invoice_type: "cash_sale", party_name: "عميل", created_at: "2026-12-02T10:00:00.000Z", invoice_items: [{ id: "l2", product_name: "سلك 2 مم", unit: "لفة", qty: 1, price: 400 }] },
    ] as never;
    await saveLinesFromQuery(rows, null, "u1");
    const found = await purchasePricesFromDevice("سلك", "u1");
    // Only the purchase invoice: a sale line is not a price he bought at.
    expect(found.map((r) => r.id)).toEqual(["l1"]);
    expect(found[0]!.price).toBe(320);
    expect(found[0]!.invoices.party_name).toBe("مورد أ");
    expect(await purchasePricesFromDevice("مفيش", "u1")).toEqual([]);
  });

  it("a fresh copy that only reaches a month is widened, not kept for the day", async () => {
    // A phone on a weak link saved 30 days this morning. It must not answer «كفاية» for a year.
    await writeLinesMirror("u1", [], new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());
    await warmLinesMirror("u1");
    const after = await readLinesMirror("u1");
    const from = Date.parse(after?.fromIso ?? "");
    expect(Number.isFinite(from)).toBe(true);
    expect(from).toBeLessThanOrEqual(Date.now() - 300 * 24 * 60 * 60 * 1000);
  });

  it("a copy that already reaches the whole year is not downloaded again", async () => {
    const wide = new Date(Date.now() - (LINES_MIRROR_DAYS + 5) * 24 * 60 * 60 * 1000).toISOString();
    await writeLinesMirror("u1", [], wide);
    const before = await readLinesMirror("u1");
    expect(await warmLinesMirror("u1")).toBe(true);
    expect((await readLinesMirror("u1"))?.savedAt).toBe(before?.savedAt);
    expect(LINES_MIRROR_DAYS).toBeGreaterThanOrEqual(366);
  });

  it("an empty answer never widens a copy that already holds invoices", async () => {
    // السيرفر ردّ فاضي: مفيش توسيع.
    (globalThis as { __rows?: unknown[] }).__rows = [];
    const row = { id: "i1", invoice_type: "cash_sale", party_name: "x", created_at: "2026-12-01T10:00:00.000Z", invoice_items: [] } as never;
    await writeLinesMirror("u1", [row], new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString());
    const before = await readLinesMirror("u1");
    await warmLinesMirror("u1");
    const after = await readLinesMirror("u1");
    // Same window, same rows: nothing was claimed on an empty answer.
    delete (globalThis as { __rows?: unknown[] }).__rows;
    expect(after?.fromIso).toBe(before?.fromIso);
    expect(after?.rows.length).toBe(1);
    // النداء اللي مش بيرد في بيئة الاختبار بياخد مهلته (٣ ثواني) وخلاص، مش ٥ ثواني مهلة الاختبار.
  }, 10_000);

  it("an invoice the server keeps refusing stops trying and waits for him", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const refuse = async () => {
      throw new Error("new row violates row-level security policy");
    };
    // Since #455 a refusal waits before the next try (30s, 60s, 2m, 4m), so the clock moves between
    // attempts: hammering flushQueue at the same instant would only ever be one attempt.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T09:43:00Z"));
    try {
    let last = await flushQueue("u1", refuse, () => true);
    for (let i = 1; i < MAX_SEND_FAILURES; i++) {
      vi.advanceTimersByTime(RETRY_MAX_MS);
      last = await flushQueue("u1", refuse, () => true);
    }
    expect(last.stuck).toBe(1);
    const entry = readQueue("u1")[0]!;
    expect(entry.stuck).toBe(true);
    expect(entry.failures).toBe(MAX_SEND_FAILURES);
    // The reason is his, and the server's own sentence is kept under it. A permission refusal used to
    // read «فشل الإرسال — بيحاول تاني لوحده», which promised a retry that could never work.
    expect(entry.lastError).toContain("صلاحية");
    expect(entry.lastErrorRaw).toContain("row-level security");
    // A stuck invoice is not tried again behind his back.
    const quiet = await flushQueue("u1", refuse, () => true);
    expect(quiet).toMatchObject({ failed: 0, stuck: 0, remaining: 1 });
    } finally {
      vi.useRealTimers();
    }
  });

  it("«جرّب تاني» puts a stuck invoice back in the queue with a clean slate", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const refuse = async () => {
      throw new Error("boom");
    };
    // Same wait between attempts as above: without it the entry is never due and never gets stuck.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-14T09:43:00Z"));
    try {
      for (let i = 0; i < MAX_SEND_FAILURES; i++) {
        if (i > 0) vi.advanceTimersByTime(RETRY_MAX_MS);
        await flushQueue("u1", refuse, () => true);
      }
    } finally {
      vi.useRealTimers();
    }
    expect(readQueue("u1")[0]!.stuck).toBe(true);
    expect(retryQueued("u1", readQueue("u1")[0]!.localId)).toBe(true);
    const after = readQueue("u1")[0]!;
    expect(after.stuck).toBeUndefined();
    expect(after.lastError).toBeUndefined();
    expect(after.lastErrorRaw).toBeUndefined();
    expect(after.failures).toBe(0);
    const r = await flushQueue("u1", async () => undefined, () => true);
    expect(r.sent).toBe(1);
  });

  it("a session that expired is not a refusal: the invoice waits, it is not parked", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const r = await flushQueue("u1", async () => { throw new Error("not authenticated"); }, () => true);
    expect(r).toMatchObject({ failed: 0, waiting: 1, stuck: 0, remaining: 1 });
    const entry = readQueue("u1")[0]!;
    expect(entry.lastError).toBeUndefined();
    expect(entry.stuck).toBeUndefined();
  });

  it("a number the server already used is replaced from the block, and the invoice goes now", async () => {
    enqueueInvoice("u1", { ...inv(5), number: "CS-10640" }, line(5), 1000);
    const seen: (string | undefined)[] = [];
    const send = async (i: NewInvoice) => {
      seen.push(i.number);
      if (i.number === "CS-10640") throw Object.assign(new Error("duplicate key value violates unique constraint \"invoices_number_key\""), { code: "23505" });
    };
    let reserved = 0;
    const r = await flushQueue("u1", send, () => true, undefined, undefined, { next: () => "CS-10644", reserve: async () => { reserved++; } });
    expect(r).toMatchObject({ sent: 1, failed: 0, repaired: 1, stuck: 0, remaining: 0 });
    expect(seen).toEqual(["CS-10640", "CS-10644"]);
    expect(reserved).toBe(0);
  });

  it("a number outside the reserved block is replaced too, and a spent block is refilled first", async () => {
    enqueueInvoice("u1", { ...inv(5), number: "CS-10700" }, line(5), 1000);
    const seen: (string | undefined)[] = [];
    const send = async (i: NewInvoice) => {
      seen.push(i.number);
      if (i.number !== "CS-10740") throw new Error("invoice number is not in your reserved range");
    };
    let reserved = 0;
    let handed = 0;
    const r = await flushQueue("u1", send, () => true, undefined, undefined, {
      next: () => (handed++ === 0 ? null : "CS-10740"),
      reserve: async () => { reserved++; },
    });
    expect(reserved).toBe(1);
    expect(r).toMatchObject({ sent: 1, failed: 0, repaired: 1 });
    expect(seen).toEqual(["CS-10700", "CS-10740"]);
  });

  it("a printed number that gets replaced says so on the invoice, and only then", async () => {
    markPrinted("u1", "CS-10640");
    enqueueInvoice("u1", { ...inv(5), number: "CS-10640" }, line(5), 1000);
    const send = async (i: NewInvoice) => {
      if (i.number === "CS-10640") throw Object.assign(new Error("duplicate key value violates unique constraint \"invoices_number_key\""), { code: "23505" });
      return { number: i.number };
    };
    await flushQueue("u1", send, () => true, undefined, undefined, { next: () => "CS-10644", reserve: async () => {} });
    expect(numberChangeFor("u1", "CS-10644")).toMatchObject({ from: "CS-10640", to: "CS-10644" });
    // The sheet in his hand still says 10640 until it is printed again with the new number.
    expect(staleNumberNotice("u1", "CS-10644")).toMatchObject({ from: "CS-10640", to: "CS-10644" });
    markPrinted("u1", "CS-10644");
    expect(staleNumberNotice("u1", "CS-10644")).toBeNull();
  });

  it("a number nobody ever printed changes in silence", async () => {
    enqueueInvoice("u1", { ...inv(5), number: "CS-10640" }, line(5), 1000);
    const send = async (i: NewInvoice) => {
      if (i.number === "CS-10640") throw Object.assign(new Error("duplicate key value violates unique constraint \"invoices_number_key\""), { code: "23505" });
      return { number: i.number };
    };
    const r = await flushQueue("u1", send, () => true, undefined, undefined, { next: () => "CS-10644", reserve: async () => {} });
    expect(r).toMatchObject({ sent: 1, repaired: 1 });
    expect(readNumberChanges("u1")).toEqual([]);
    expect(staleNumberNotice("u1", "CS-10644")).toBeNull();
  });

  it("ignores corrupt storage", () => {
    expect(parseQueue("{bad")).toEqual([]);
    expect(parseSnapshot("nope")).toEqual({});
    expect(parseSnapshot(serializeSnapshot({ products: { data: [1], savedAt: 5 } }))["products"]?.data).toEqual([1]);
  });
});

import { pageCss, paperWidthPx } from "./print-settings";
import { adsAllowedOn } from "./ads-config";
describe("print + ads settings", () => {
  it("fits receipt paper", () => {
    expect(pageCss("thermal58", 80)).toContain("size:48mm 80mm");
    expect(pageCss("thermal80", 123)).toContain("size:72mm 123mm");
    expect(pageCss("a4")).toContain("margin:10mm");
    expect(paperWidthPx("thermal58")).toBeLessThan(paperWidthPx("thermal80"));
  });
  it("never shows ads while ads are disabled or on invoice screens", () => {
    expect(adsAllowedOn("/")).toBe(false);
    expect(adsAllowedOn("/new-invoice")).toBe(false);
  });
});

describe("offline fallback never waits on the network", () => {
  beforeEach(() => localStorage.clear());
  const setOnline = (v: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(v);

  it("offline with no saved copy returns the empty value without calling the server", async () => {
    setOnline(false);
    const fn = vi.fn(() => new Promise<string[]>(() => {})); // would hang forever
    await expect(withOfflineFallback("notifications", fn, [])).resolves.toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("offline uses the saved copy", async () => {
    setOnline(false);
    localStorage.setItem(offlineLastUserStorageKey(), "u1");
    localStorage.setItem(offlineStorageKey("u1"), serializeSnapshot({ team: { data: { me: "x" }, savedAt: 1 } }));
    await expect(withOfflineFallback("team", async () => ({ me: "server" as string | null }), { me: null as string | null })).resolves.toEqual({ me: "x" });
  });

  it("online asks the server", async () => {
    setOnline(true);
    await expect(withOfflineFallback("team", async () => ({ me: "server" as string | null }), { me: null as string | null })).resolves.toEqual({ me: "server" });
  });
});

describe("a voucher an older build queued beside the invoice", () => {
  beforeEach(() => localStorage.clear());
  const pay = { party_type: "customer" as const, party_id: "c1", party_name: "ع", amount: 385, notes: null };
  /** A queue entry as a build from before 11 December wrote it: the invoice plus its own voucher. */
  const queueWithVoucher = (sent = false) => {
    const e = enqueueInvoice("u1", inv(115), line(115), 1000);
    const key = `oqueue-v2:u1:${cacheScope("u1")}`;
    const queue = (JSON.parse(localStorage.getItem(key) as string) as Record<string, unknown>[]).map((q) =>
      q["localId"] === e.localId ? { ...q, extraPayment: pay, ...(sent ? { invoiceSent: true } : {}) } : q,
    );
    localStorage.setItem(key, JSON.stringify(queue));
  };

  it("sends the invoice and its payment in one call", async () => {
    queueWithVoucher();
    const payments: unknown[] = [];
    const r = await flushQueue("u1", async (_inv, _items, _key, payment) => void payments.push(payment), () => true, async () => { throw new Error("never used"); });
    expect(payments).toEqual([pay]);
    expect(r.remaining).toBe(0);
  });

  it("keeps an old entry whose invoice went out before the payment did", async () => {
    queueWithVoucher(true);
    let invoices = 0;
    let paid = 0;
    const r = await flushQueue("u1", async () => void invoices++, () => true, async () => void paid++);
    expect(invoices).toBe(0);
    expect(paid).toBe(1);
    expect(r.remaining).toBe(0);
  });
});

describe("a copy served from the device says so", () => {
  const USER = "u-stale";
  const offline = (on: boolean) => Object.defineProperty(navigator, "onLine", { value: on, configurable: true });

  beforeEach(() => {
    localStorage.clear();
    offline(true);
  });

  const seed = async (key: string, data: unknown) => {
    localStorage.setItem(offlineStorageKey(USER), serializeSnapshot({ [key]: { data, savedAt: 1700000000000 } } as never));
    localStorage.setItem(offlineLastUserStorageKey(), USER);
    offline(false);
    return withOfflineFallback(key as never, async () => { throw new Error("no network"); }, [] as never);
  };

  it("marks the key and its saved time when the network cannot answer", async () => {
    const seen: number[] = [];
    const off = subscribeServedCopies(() => seen.push(servedCopiesSnapshot().length));
    const value = await seed("home_summary", { today_sales: 5 });
    expect(value).toEqual({ today_sales: 5 });
    expect(servedCopiesSnapshot()).toEqual([{ key: "home_summary", savedAt: 1700000000000 }]);
    expect(seen.length).toBeGreaterThan(0);
    off();
  });

  it("clears the mark as soon as a live answer arrives", async () => {
    await seed("products", [1]);
    expect(servedCopiesSnapshot().some((c) => c.key === "products")).toBe(true);
    offline(true);
    await withOfflineFallback("products", async () => [2]);
    expect(servedCopiesSnapshot().some((c) => c.key === "products")).toBe(false);
  });
});

/**
 * الرد اللي الطابور بيطلبه من إرسال التعديل: الصف اللي رجع من السيرفر.
 *
 * `flushQueue` ما بيعتبرش التعديل اتبعت لمجرد إن النداء رجع بلا خطأ — لازم اللي رجع يطابق اللي
 * اتبعت (`editReachedServer`)، عشان تعديل «نجح» من غير ما يتكتب ما يختفيش من الطابور في السكوت.
 * الاختبارات القديمة كانت بترجّع `undefined`، فبقت تفشل من غير ما يكون في البرنامج عيب.
 */
const echo = (invoice: { total?: unknown; subtotal?: unknown }, items: unknown[]) => ({
  total: invoice.total,
  subtotal: invoice.subtotal,
  invoice_items: items,
});

describe("a queued edit carries the split of what was paid", () => {
  beforeEach(() => localStorage.clear());

  it("hands the split to the sender when the edit lands", async () => {
    const parts = [{ method: "نقدي", amount: 115, reference: null }];
    enqueueInvoiceUpdate("u1", "inv-1", inv(115), line(115), 1000, parts);
    const calls: unknown[] = [];
    const r = await flushQueue(
      "u1",
      async () => {
        throw new Error("no creates in this queue");
      },
      () => true,
      undefined,
      async (id, invoice, items, paid) => {
        calls.push({ id, paid });
        return echo(invoice, items);
      },
    );
    expect(calls).toEqual([{ id: "inv-1", paid: parts }]);
    expect(r.updated).toBe(1);
    expect(r.remaining).toBe(0);
  });

  it("sends no split when the edit did not move what was paid", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(115), line(115), 1000);
    let paid: unknown = "untouched";
    await flushQueue(
      "u1",
      async () => {
        throw new Error("no creates in this queue");
      },
      () => true,
      undefined,
      async (_id, _i, _t, parts) => void (paid = parts),
    );
    expect(paid).toBeUndefined();
  });
});

describe("dropping a queued edit", () => {
  beforeEach(() => localStorage.clear());

  it("drops the edit of the invoice that was deleted and keeps everything else", () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    enqueueInvoiceUpdate("u1", "inv-a", inv(2), line(2), 2000);
    enqueueInvoiceUpdate("u1", "inv-b", inv(3), line(3), 3000);
    expect(dropQueuedEdit("u1", "inv-a")).toBe(true);
    const left = readQueue("u1");
    expect(left).toHaveLength(2);
    expect(left.some((q) => q.invoiceId === "inv-a")).toBe(false);
    expect(left.some((q) => q.invoiceId === "inv-b")).toBe(true);
    // An invoice that was never sent is not an edit, and a delete does not touch it.
    expect(left.some((q) => !q.kind)).toBe(true);
  });

  it("says so when there was nothing queued for that invoice", () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    expect(dropQueuedEdit("u1", "inv-a")).toBe(false);
    expect(readQueue("u1")).toHaveLength(1);
  });
});

describe("an invoice the server says is gone", () => {
  beforeEach(() => localStorage.clear());

  it("leaves the queue and its save key is never sent again", async () => {
    const entry = enqueueInvoice("u1", inv(1), line(1), 1000);
    const r = await flushQueue(
      "u1",
      async () => {
        throw Object.assign(new Error("INVOICE_DELETED: 10646-6f2c"), { code: "IN001" });
      },
      () => true,
    );
    expect(readQueue("u1")).toHaveLength(0);
    expect(r.remaining).toBe(0);
    expect(readDeleted("u1")).toContain(entry.localId);
    // The screen retrying the same save key must not put it back in the queue.
    enqueueInvoice("u1", inv(1), line(1), 2000, entry.localId);
    expect(readQueue("u1")).toHaveLength(0);
  });

  it("drops it on the code alone, when the wording does not arrive", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const r = await flushQueue(
      "u1",
      async () => {
        throw Object.assign(new Error("bad request"), { code: "IN001" });
      },
      () => true,
    );
    expect(readQueue("u1")).toHaveLength(0);
    expect(r.remaining).toBe(0);
  });

  it("keeps it when the answer is only «not found»", async () => {
    enqueueInvoice("u1", inv(1), line(1), 1000);
    const r = await flushQueue(
      "u1",
      async () => {
        throw new Error("not found");
      },
      () => true,
    );
    expect(readQueue("u1")).toHaveLength(1);
    expect(r.remaining).toBe(1);
  });

  it("is written down as deleted the moment the phone removes it", () => {
    const entry = enqueueInvoice("u1", inv(1), line(1), 1000);
    removeQueued("u1", entry.localId);
    expect(readQueue("u1")).toHaveLength(0);
    expect(isDeleted("u1", entry.localId)).toBe(true);
  });
});

describe("an edit that pays more than the invoice", () => {
  beforeEach(() => localStorage.clear());

  // A purchase of 11,821.50 that he settled with 21,000: the invoice carries the whole 21,000 and the
  // 9,178.50 above it is the party's credit. Nothing else is written — a voucher beside a paid figure
  // is the same money twice, which is what put 9,178.50 on عميل تجريبي ١'s account twice on 10 December.
  const paidAbove = (total: number, paid: number): NewInvoice => ({
    invoice_type: "purchase",
    party_id: "s1",
    party_name: "عميل تجريبي ٢",
    subtotal: total,
    discount: 0,
    total,
    paid_amount: paid,
    notes: null,
  });
  const noCreates = async () => {
    throw new Error("no creates in this queue");
  };

  it("sends the edit once and no voucher: the invoice carries the whole paid amount", async () => {
    enqueueInvoiceUpdate("u1", "inv-10649", paidAbove(11821.5, 21000), [], 1000);
    const updates: { id: string; paid?: number }[] = [];
    const payments: { id?: string; amount: number }[] = [];
    const r = await flushQueue(
      "u1",
      noCreates,
      () => true,
      async (p) => void payments.push(p),
      async (id, invoice, items) => {
        updates.push({ id, paid: invoice.paid_amount });
        return echo(invoice, items);
      },
    );
    expect(updates).toEqual([{ id: "inv-10649", paid: 21000 }]);
    expect(payments).toEqual([]);
    expect(r.updated).toBe(1);
    expect(r.remaining).toBe(0);
  });

  it("writes nothing extra when the same edit is saved a second time", async () => {
    const payments: { id?: string; amount: number }[] = [];
    const updates: string[] = [];
    const flush = () =>
      flushQueue(
        "u1",
        noCreates,
        () => true,
        async (p) => void payments.push(p),
        async (id, invoice, items) => {
          updates.push(id);
          return echo(invoice, items);
        },
      );
    enqueueInvoiceUpdate("u1", "inv-10649", paidAbove(11821.5, 21000), [], 1000);
    await flush();
    // He opens the invoice again, changes nothing about the money, and saves.
    enqueueInvoiceUpdate("u1", "inv-10649", paidAbove(11821.5, 21000), [], 2000);
    await flush();
    expect(updates).toEqual(["inv-10649", "inv-10649"]);
    expect(payments).toEqual([]);
    expect(readQueue("u1")).toHaveLength(0);
  });

  /** An entry a phone queued with a build from before 11 December: invoice plus its own voucher. */
  const queueOldEntryWithVoucher = (excess: Record<string, unknown>) => {
    enqueueInvoiceUpdate("u1", "inv-10649", inv(11821.5), [], 1000);
    const key = Object.keys(localStorage).find((k) => k.startsWith("oqueue-v2:u1:"));
    expect(key, "the queue key").toBeTruthy();
    const stored = JSON.parse(localStorage.getItem(key as string) as string);
    stored[0].extraPayment = excess;
    localStorage.setItem(key as string, JSON.stringify(stored));
  };

  const excess = {
    id: "pay-10649",
    party_type: "customer" as const,
    party_id: "c1",
    party_name: "عميل تجريبي ١",
    amount: 9178.5,
    notes: "دفعة مع تعديل فاتورة",
    method: null,
    reference: null,
  };

  it("still sends the voucher an older build queued beside the invoice", async () => {
    queueOldEntryWithVoucher(excess);
    const payments: { id?: string; amount: number }[] = [];
    const updates: string[] = [];
    const r = await flushQueue(
      "u1",
      noCreates,
      () => true,
      async (p) => void payments.push(p),
      async (id, invoice, items) => {
        updates.push(id);
        return echo(invoice, items);
      },
    );
    expect(updates).toEqual(["inv-10649"]);
    expect(payments).toEqual([excess]);
    expect(r.remaining).toBe(0);
  });

  it("keeps that old edit waiting when its voucher is refused, rather than dropping the money", async () => {
    queueOldEntryWithVoucher(excess);
    const r = await flushQueue(
      "u1",
      noCreates,
      () => true,
      async () => {
        throw new Error("invalid amount");
      },
      async (_id, invoice, items) => echo(invoice, items),
    );
    expect(r.updated).toBe(0);
    expect(readQueue("u1")).toHaveLength(1);
    expect(readQueue("u1")[0]!.lastError).toBeTruthy();
  });
});
