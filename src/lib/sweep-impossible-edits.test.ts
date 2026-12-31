import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NewInvoice } from "./data";
import { enqueueInvoice, enqueueInvoiceUpdate, flushQueue, MAX_SEND_FAILURES, readEditSweeps, readQueue, RETRY_MAX_MS, sweepImpossibleEdits } from "./offline-queue";

/**
 * البرنامج بينضّف نفسه من التعديلات المستحيلة (قرار مينا، ١٧ ديسمبر).
 *
 * تحويل نوع فاتورة محفوظة بيرفضه السيرفر قبل أي كتابة، فشيل السجل آمن ١٠٠٪: الفاتورة الأصلية ما
 * اتلمستش. وأي رفض تاني (شبكة، صلاحية مؤقتة) لازم يفضل بيعيد المحاولة — ده اللي بيمنع ضياع تعديل.
 */
const inv = (total: number): NewInvoice => ({ invoice_type: "cash_sale", party_id: "p1", party_name: "احمد فاروق", subtotal: total, discount: 0, total, paid_amount: total, notes: null });

class KindSwitchError extends Error {
  constructor() {
    super("kind switch failed");
    this.name = "KindSwitchError";
  }
}

async function makeStuck(send: () => Promise<unknown>) {
  for (let i = 0; i < MAX_SEND_FAILURES; i++) {
    await flushQueue("u1", async () => undefined, () => true, undefined, send);
    vi.advanceTimersByTime(RETRY_MAX_MS);
  }
}

describe("تنظيف التعديلات المستحيلة", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T20:00:00Z"));
  });

  it("تعديل اتوقف بسبب تحويل نوع مرفوض بيتشال لوحده، والفاتورة ما بتتمسحش", async () => {
    enqueueInvoiceUpdate("u1", "inv-7", inv(1971), [], Date.now());
    await makeStuck(async () => {
      throw new KindSwitchError();
    });
    expect(readQueue("u1")[0]!.stuck).toBe(true);
    expect(readQueue("u1")[0]!.lastErrorKind).toBe("kind-switch");

    const done = sweepImpossibleEdits("u1");
    expect(done.removed).toBe(1);
    expect(done.invoiceIds).toEqual(["inv-7"]);
    expect(readQueue("u1")).toHaveLength(0);
    // والسجل فيه السطر عشان لو سأل
    const log = readEditSweeps("u1");
    expect(log).toHaveLength(1);
    expect(log[0]!.invoiceId).toBe("inv-7");
    // السجل بيحمل الفاتورة قبل وبعد، عشان أي حركة في الرقم تتفسّر من السجل مش بالتخمين
    expect(log[0]!.after?.total).toBe(1971);
    expect(log[0]!.after?.paid_amount).toBe(1971);
    vi.useRealTimers();
  });

  it("تعديل اتوقف بسبب تاني (رفض سيرفر عادي) ما بيتشالش", async () => {
    enqueueInvoiceUpdate("u1", "inv-8", inv(500), [], Date.now());
    await makeStuck(async () => {
      throw new Error("invalid paid amount");
    });
    expect(readQueue("u1")[0]!.stuck).toBe(true);
    expect(sweepImpossibleEdits("u1").removed).toBe(0);
    expect(readQueue("u1")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("فاتورة جديدة متوقفة (مش تعديل) ما بتتشالش — دي فلوس مستحقة", () => {
    // ٣١ ديسمبر ٢٠٢٦: البنود مطلوبة (الحفظ بيرفض إجمالي بلا بنود، ٢٧ ديسمبر).
    enqueueInvoice("u1", inv(90001), [{ product_id: "p1", name: "x", qty: 1, price: 90001, discount: 0, total: 90001, unit_factor: 1 } as never], Date.now());
    // بنحط علامة التوقف مباشرة: الفاتورة الجديدة بتتبعت من مسار تاني، والمهم هنا إن النوع create.
    const key = Object.keys(localStorage).find((k) => k.startsWith("oqueue-")) as string;
    const q = readQueue("u1");
    q[0] = { ...q[0]!, stuck: true, failures: MAX_SEND_FAILURES, lastErrorKind: "kind-switch" };
    localStorage.setItem(key, JSON.stringify(q));
    expect(sweepImpossibleEdits("u1").removed).toBe(0);
    expect(readQueue("u1")).toHaveLength(1);
    vi.useRealTimers();
  });
});
