import { beforeEach, describe, expect, it } from "vitest";
import type { NewInvoice } from "./data";
import {
  enqueueInvoice,
  enqueueInvoiceUpdate,
  foldQueuedUpdatesIntoCreations,
  readQueue,
} from "./offline-queue";

/**
 * **تعديل فاتورة موجودة على الجهاز بس** (٢٠ ديسمبر ٢٠٢٦).
 *
 * التعديل كان بيتسجّل صف `update` منفصل، والصف ده بيتطبّق فوق صف من السيرفر بس — ففاتورة اتولدت على
 * التليفون واتعدلت كانت تفضل معروضة بنسختها القديمة (نقدي)، والتعديل مش باين، وبعد ٥ محاولات
 * `sweepImpossibleEdits` يمسحه في السكوت. دلوقتي التعديل بيتكتب في صف الإنشاء نفسه.
 */
const credit = (total: number): NewInvoice => ({
  invoice_type: "credit_sale",
  party_id: "p1",
  party_name: "احمد فاروق",
  subtotal: total,
  discount: 0,
  total,
  paid_amount: 0,
  notes: null,
});

const cash = (total: number): NewInvoice => ({ ...credit(total), invoice_type: "cash_sale", paid_amount: total });

const item = (total: number) => ({ product_id: "pr1", product_name: "صنف", unit: "قطعة", qty: 1, price: total, discount: 0, unit_factor: 1, total });

beforeEach(() => localStorage.clear());

describe("تعديل فاتورة على الجهاز", () => {
  it("التعديل بيتكتب في صف الإنشاء، ومفيش صف تعديل، والفاتورة تبقى آجل بمدفوع صفر", () => {
    const created = enqueueInvoice("u1", cash(5593.62), [item(5593.62)]);
    const edit = enqueueInvoiceUpdate("u1", created.localId, credit(5593.62), [item(5593.62)], Date.now(), null);

    const queue = readQueue("u1");
    expect(queue).toHaveLength(1);
    expect(queue[0]!.localId).toBe(created.localId);
    expect(queue[0]!.kind ?? "create").not.toBe("update");
    expect(queue[0]!.invoice.invoice_type).toBe("credit_sale");
    expect(Number(queue[0]!.invoice.paid_amount)).toBe(0);
    // الصف اللي رجع من الدالة هو صف الإنشاء المعدّل نفسه، مش صف تعديل.
    expect(edit.localId).toBe(created.localId);
  });

  it("بعد إعادة الفتح: صف واحد، آجل، مدفوع صفر", () => {
    const created = enqueueInvoice("u1", cash(5593.62), [item(5593.62)]);
    enqueueInvoiceUpdate("u1", created.localId, credit(5593.62), [item(5593.62)], Date.now(), null);
    // إعادة قراءة من التخزين (زي ما البرنامج بيعمل لما يفتح تاني).
    const again = readQueue("u1");
    expect(again).toHaveLength(1);
    expect(again[0]!.invoice.invoice_type).toBe("credit_sale");
    expect(Number(again[0]!.invoice.paid_amount)).toBe(0);
  });

  it("تعديل فاتورة موجودة على السيرفر يفضل صف تعديل لوحده زي ما هو", () => {
    const before = cash(100);
    const edit = enqueueInvoiceUpdate("u1", "server-invoice-1", credit(100), [item(100)], Date.now(), null, before);
    const queue = readQueue("u1");
    expect(queue).toHaveLength(1);
    expect(queue[0]!.kind).toBe("update");
    expect(queue[0]!.localId).toBe(edit.localId);
    expect(queue[0]!.invoiceId).toBe("server-invoice-1");
  });
});

describe("ترحيل صفوف التعديل القديمة", () => {
  it("بيطوي التعديل في صف الإنشاء، والمرة التانية بتلاقي صفر", () => {
    const created = enqueueInvoice("u1", cash(5593.62), [item(5593.62)]);
    // صف تعديل قديم مكتوب بالإيد (زي اللي على تليفون مينا من الكود القديم): بناخد مفتاح التخزين
    // الحقيقي من الطابور نفسه ونحط صف تعديل جنب صف الإنشاء.
    const key = Object.keys(localStorage).find((k) => k.startsWith("oqueue-v2:u1"))!;
    const creation = readQueue("u1")[0]!;
    localStorage.setItem(
      key,
      JSON.stringify([
        creation,
        { localId: "U-legacy", createdAt: Date.now(), kind: "update", invoiceId: created.localId, invoice: credit(5593.62), items: [item(5593.62)], paidParts: [] },
      ]),
    );

    const first = foldQueuedUpdatesIntoCreations("u1");
    expect(first.folded).toBe(1);
    const queue = readQueue("u1");
    expect(queue.filter((q) => q.kind === "update")).toHaveLength(0);
    expect(queue).toHaveLength(1);
    expect(queue[0]!.invoice.invoice_type).toBe("credit_sale");

    // تشغيل تاني: مفيش حاجة تتطوى تاني.
    expect(foldQueuedUpdatesIntoCreations("u1").folded).toBe(0);
  });

  it("صف تعديل مالوش صف إنشاء بيفضل زي ما هو", () => {
    // مفتاح التخزين بيتبني من المستخدم والشركة: بنعمله بأول كتابة حقيقية.
    enqueueInvoice("u1", cash(1), [item(1)]);
    const key = Object.keys(localStorage).find((k) => k.startsWith("oqueue-v2:u1"))!;
    const keep = readQueue("u1");
    localStorage.setItem(
      key,
      JSON.stringify([...keep, { localId: "U-x", createdAt: Date.now(), kind: "update", invoiceId: "ghost", invoice: credit(10), items: [item(10)] }]),
    );
    expect(foldQueuedUpdatesIntoCreations("u1").folded).toBe(0);
    // صف الإنشاء زي ما هو، وصف التعديل اليتيم زي ما هو — مفيش مسح في السكوت.
    const after = readQueue("u1");
    expect(after).toHaveLength(2);
    expect(after.some((q) => q.localId === "U-x" && q.kind === "update")).toBe(true);
  });
});

/**
 * **الرقم بيفضل مع الفاتورة بعد التعديل** (٢٣ ديسمبر ٢٠٢٦، ٣٣١).
 *
 * الفاتورة بتاخد رقمها على الجهاز قبل الطباعة، والتعديل بيسيب الرقم بره الحمولة — فصف الإنشاء كان
 * بيتبدّل بحمولة من غير رقم، والفاتورة تتحوّل «مسودة» وتفقد رقمها بعد ريفريش، والعدّاد بعدها يدّي
 * نفس الرقم لمستند تاني. الاختبار ده بيسأل الطابور نفسه، مش الشاشة.
 */
describe("رقم الفاتورة بعد التعديل", () => {
  it("الرقم اللي اتاخد على الجهاز بيفضل على صف الإنشاء بعد التعديل", () => {
    const withNumber = { ...cash(30), number: "00001" } as NewInvoice;
    const created = enqueueInvoice("u1", withNumber, [item(30)]);
    expect(created.invoice.number).toBe("00001");

    // تعديل زي اللي الشاشة بتبعته: حمولة من غير رقم.
    enqueueInvoiceUpdate("u1", created.localId, cash(53), [item(53)], Date.now(), null);

    const queue = readQueue("u1");
    expect(queue).toHaveLength(1);
    expect(queue[0]!.invoice.number).toBe("00001");
    expect(queue[0]!.number ?? "00001").toBe("00001");
  });
});
