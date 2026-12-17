import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewInvoice } from "./data";
import {
  MAX_SEND_FAILURES,
  RETRY_BASE_MS,
  RETRY_MAX_MS,
  enqueueInvoiceUpdate,
  flushQueue,
  nextQueuedAttemptIn,
  readQueue,
  retryDelayMs,
} from "./offline-queue";
import { invoiceHtml, invoiceText } from "./share";
import type { Invoice, InvoiceItem } from "./types";

const inv = (total: number, paid: number): NewInvoice =>
  ({ invoice_type: "cash_sale", party_id: "p1", party_name: "الحاج أحمد المزالوة", subtotal: total, discount: 0, total, paid_amount: paid, notes: null }) as NewInvoice;

/** The four lines the invoice had on the server, and the same four plus the 105 line he added. */
const fourLines = [
  { product_name: "بامية بسمة", qty: 1, price: 550, total: 550 },
  { product_name: "بسمة شوربة خضار", qty: 0.25, price: 500, total: 125 },
  { product_name: "جلاش سوبر الجوهرة", qty: 1, price: 240, total: 240 },
  { product_name: "وراك اطيب", qty: 5, price: 72, total: 360 },
] as unknown as InvoiceItem[];
const fiveLines = [...fourLines, { product_name: "غزل بنات ١٠ ج", qty: 1, price: 105, total: 105 } as unknown as InvoiceItem];

const noop = async () => undefined;
const online = () => true;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-14T09:43:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("تعديل فشل شبكة بيفضل بيحاول — تعديل السيرفر رفضه بيسكت", () => {
  it("فشل الشبكة ما بيسكتش التعديل أبدًا (مش رفض من السيرفر)", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380, 1380), fiveLines, Date.now());
    const sendUpdate = async () => {
      throw new TypeError("Failed to fetch");
    };
    const r = await flushQueue("u1", noop, online, undefined, sendUpdate);
    // فشل الشبكة = «مستني» مش «مرفوض»: مفيش عدّاد رفوض، ومفيش سطر خطأ، والسجل باقي.
    expect(r.failed).toBe(0);
    expect(r.remaining).toBe(1);
    expect(readQueue("u1")[0]!.failures ?? 0).toBe(0);
    expect(readQueue("u1")[0]!.stuck).toBeUndefined();
    // وبيفضل بيحاول: كل دورة بتندّه تاني.
    for (let i = 0; i < 3; i++) {
      await flushQueue("u1", noop, online, undefined, sendUpdate);
    }
    expect(readQueue("u1")).toHaveLength(1);
  });

  it("رفض السيرفر المتكرر بيسكّت التعديل بعد ٥ رفوض (عشان ما يجمّدش البرنامج)", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380, 1380), fiveLines, Date.now());
    const refusal = { code: "P0001", message: "invalid paid amount" };
    let calls = 0;
    const sendUpdate = async () => {
      calls += 1;
      throw refusal;
    };

    const first = await flushQueue("u1", noop, online, undefined, sendUpdate);
    expect(calls).toBe(1);
    expect(first.remaining).toBe(1);
    expect(readQueue("u1")[0]!.failures).toBe(1);

    // Same moment: not due, so no request goes out — but the entry is still there.
    const again = await flushQueue("u1", noop, online, undefined, sendUpdate);
    expect(calls).toBe(1);
    expect(again.waiting).toBe(1);
    expect(readQueue("u1")).toHaveLength(1);

    // ورا كل فترة تأخير بيحاول تاني — لحد ما يكمّل ٥ رفوض.
    for (let i = 2; i <= MAX_SEND_FAILURES; i++) {
      vi.advanceTimersByTime(retryDelayMs(i - 1) + 1);
      await flushQueue("u1", noop, online, undefined, sendUpdate);
      expect(calls).toBe(i);
      expect(readQueue("u1")).toHaveLength(1);
    }
    const entry = readQueue("u1")[0]!;
    expect(entry.failures).toBe(MAX_SEND_FAILURES);
    // السيرفر رفضه ٥ مرات: خلاص. مفيش محاولة تلقائية تانية — ده اللي كان بيجمّد البرنامج.
    expect(entry.stuck).toBe(true);
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(RETRY_MAX_MS);
      await flushQueue("u1", noop, online, undefined, sendUpdate);
    }
    expect(calls).toBe(MAX_SEND_FAILURES);
    // والسجل باقي بسببه، مستني «جرّب تاني» أو «شيل التعديل».
    expect(readQueue("u1")).toHaveLength(1);
    // السجل لسه في الطابور (مش اتمسح)، ومش «مستحق» لمحاولة تلقائية لأن الشرط بيمنعه.
    expect(nextQueuedAttemptIn("u1")).not.toBeNull();
  });

  it("لما الشبكة ترجع، التعديل بيتبعت بالخمسة بنود والإجمالي الجديد", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380, 1380), fiveLines, Date.now());
    const sent: { items: number; total: number; paid: number }[] = [];
    let down = true;
    const sendUpdate = async (_id: string, payload: NewInvoice, items: InvoiceItem[]) => {
      if (down) throw new Error("timeout: the edit did not reach the server");
      sent.push({ items: items.length, total: Number(payload.total), paid: Number(payload.paid_amount) });
      // النداء الحقيقي بيرجّع الفاتورة اللي السيرفر حفظها (`updateInvoice` في route.tsx)، والطابور بقى
      // بيتأكد إن اللي رجع هو اللي اتبعت قبل ما يشيل السجل. الـstub القديم كان بيرجّع لا شيء.
      return { id: "inv-1", invoice_type: "cash_sale", subtotal: 1380, discount: 0, total: 1380, paid_amount: 1380 };
    };

    // The connection is gone: the entry stays, and a lost answer is not a refusal.
    await flushQueue("u1", noop, online, undefined, sendUpdate);
    expect(readQueue("u1")).toHaveLength(1);
    expect(readQueue("u1")[0]!.failures ?? 0).toBe(0);

    down = false;
    const r = await flushQueue("u1", noop, online, undefined, sendUpdate);
    expect(r.updated).toBe(1);
    expect(sent).toEqual([{ items: 5, total: 1380, paid: 1380 }]);
    expect(readQueue("u1")).toHaveLength(0);
  });

  it("تعديل تاني على نفس الفاتورة بيستبدل اللي في الطابور، مش يتجاهله", () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1275, 1275), fourLines, Date.now());
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380, 1380), fiveLines, Date.now() + 1);
    const queue = readQueue("u1");
    expect(queue).toHaveLength(1);
    expect(queue[0]!.items).toHaveLength(5);
  });

  it("الطابور بيفضل على الجهاز بعد قفل البرنامج (نفس التخزين)", () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380, 1380), fiveLines, Date.now());
    // A restart reads the same localStorage: the entry is there with its lines.
    expect(readQueue("u1")[0]!.items).toHaveLength(5);
  });

  it("الانتظار بيكبر مع كل رفض لحد سقف، وبعد كده يفضل ثابت", () => {
    expect(retryDelayMs(1)).toBe(RETRY_BASE_MS);
    expect(retryDelayMs(2)).toBe(RETRY_BASE_MS * 2);
    expect(retryDelayMs(4)).toBe(RETRY_BASE_MS * 8);
    expect(retryDelayMs(20)).toBe(RETRY_MAX_MS);
  });
});

describe("الورق بيقول إنه نسخة محلية", () => {
  const invoice = {
    id: "inv-1",
    number: "CS-10677",
    invoice_type: "cash_sale",
    party_id: "p1",
    party_name: "الحاج أحمد المزالوة",
    subtotal: 1380,
    discount: 0,
    total: 1380,
    paid_amount: 1380,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-14T09:43:00Z",
  } as unknown as Invoice;
  const note = "نسخة محلية — التعديل لسه ما اتبعتش للسيرفر";

  it("A4 بيطبع سطر النسخة المحلية", () => {
    expect(invoiceHtml(invoice, fiveLines, null, undefined, "a4", note)).toContain(note);
    expect(invoiceHtml(invoice, fiveLines, null, undefined, "a4")).not.toContain(note);
  });

  it("الحرارى بيطبع نفس السطر", () => {
    expect(invoiceHtml(invoice, fiveLines, null, undefined, "thermal80", note)).toContain(note);
  });

  it("نص الواتساب بيطبع نفس السطر", () => {
    expect(invoiceText({ ...invoice, invoice_items: fiveLines } as Invoice, null, undefined, note)).toContain(note);
  });
});
