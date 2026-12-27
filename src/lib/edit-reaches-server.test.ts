import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewInvoice } from "./data";
import { editReachedServer, enqueueInvoiceUpdate, flushQueue, readQueue } from "./offline-queue";
import type { InvoiceItem } from "./types";

/**
 * تعديل الفاتورة ما يتشالش من الطابور غير لما السيرفر **يرجّع** الفاتورة المعدّلة.
 *
 * مينا (١٦ ديسمبر): «فاتورة بيع عملت عليها تعديل تلات مرات: أعمل تعديل وأضيف صنف وأدوس حفظ، ويرجع
 * على نفس السيستم القديم بدون تعديل».
 *
 * السبب: `flushQueue` كان بيشيل سجل التعديل بمجرد إن النداء ما رجعش خطأ (`offline-queue.ts`)، من غير
 * ما يبص على اللي رجع. لو `update_invoice` رجّعت الفاتورة زي ما هي (RLS أو تريجر أو تعريف قديم)،
 * مفيش error → السجل بيتشال → التعديل يضيع، والفاتورة تفضل على السيرفر بنسختها القديمة.
 */

const inv = (total: number): NewInvoice =>
  ({ invoice_type: "cash_sale", party_id: "p1", party_name: "الحاج أحمد", subtotal: total, discount: 0, total, paid_amount: total, notes: null }) as NewInvoice;

const lines = (extra: boolean): InvoiceItem[] =>
  ([
    { product_name: "بامية بسمة", qty: 1, price: 550, total: 550 },
    { product_name: "بسمة شوربة خضار", qty: 0.25, price: 500, total: 125 },
    { product_name: "جلاش سوبر الجوهرة", qty: 1, price: 240, total: 240 },
    { product_name: "وراك اطيب", qty: 5, price: 72, total: 360 },
    ...(extra ? [{ product_name: "غزل بنات ١٠ ج", qty: 1, price: 105, total: 105 }] : []),
  ] as unknown as InvoiceItem[]);

const oldInvoice = { id: "inv-1", invoice_type: "cash_sale", subtotal: 1275, discount: 0, total: 1275, paid_amount: 1275 };
const newInvoice = { id: "inv-1", invoice_type: "cash_sale", subtotal: 1380, discount: 0, total: 1380, paid_amount: 1380 };

const noop = async () => undefined;
const online = () => true;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-16T09:43:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("هل اللي رجع هو اللي اتبعت؟", () => {
  it("إجمالي مختلف = التعديل ما وصلش", () => {
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, oldInvoice)).toBe(false);
  });

  it("نفس الإجمالي = وصل", () => {
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, newInvoice)).toBe(true);
  });

  it("مفيش رد خالص = ما وصلش", () => {
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, null)).toBe(false);
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, undefined)).toBe(false);
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, {})).toBe(false);
  });

  it("لو الرد جاي ببنوده: عدد البنود لازم يطابق", () => {
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, { ...newInvoice, invoice_items: lines(false) })).toBe(false);
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, { ...newInvoice, invoice_items: lines(true) })).toBe(true);
  });

  it("فرق نص قرش ما بيكسرش التطابق", () => {
    expect(editReachedServer({ invoice: inv(1380), items: lines(true) }, { ...newInvoice, total: 1380.004 })).toBe(true);
  });

  /**
   * **تعديل النوع آجل↔نقدي** (٢٨ ديسمبر ٢٠٢٦): `update_invoice` ما بتكتبش `invoice_type`، فالنوع بيتغيّر
   * بدالة تانية. لو التحويل ما نزلش، النداء بيرجع بنفس الإجمالي وبلا خطأ — والسجل كان بيتشال من الطابور
   * والتعديل يضيع في السكوت والفاتورة تفضل آجل. النوع بقى جزء من المطابقة.
   */
  it("النوع اللي رجع مختلف عن اللي اتبعت → التعديل ما وصلش", () => {
    expect(
      editReachedServer({ invoice: inv(1380), items: lines(true) }, { ...newInvoice, invoice_type: "credit_sale" }),
    ).toBe(false);
  });

  it("نفس النوع → التعديل وصل", () => {
    expect(
      editReachedServer({ invoice: inv(1380), items: lines(true) }, { ...newInvoice, invoice_type: "cash_sale" }),
    ).toBe(true);
  });
});

describe("الطابور ما بيضيّعش تعديل السيرفر رفضه بالسكوت", () => {
  it("السيرفر رجّع الفاتورة القديمة → السجل بيفضل في الطابور بسبب واضح", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380), lines(true), Date.now());
    const sendUpdate = async () => oldInvoice;

    const result = await flushQueue("u1", noop, online, undefined, sendUpdate);

    expect(result.updated).toBe(0);
    expect(readQueue("u1")).toHaveLength(1);
    expect(String(readQueue("u1")[0]!.lastError ?? "")).not.toBe("");
  });

  it("السيرفر رجّع الفاتورة المعدّلة → السجل بيتشال", async () => {
    enqueueInvoiceUpdate("u1", "inv-1", inv(1380), lines(true), Date.now());
    const sendUpdate = async () => newInvoice;

    const result = await flushQueue("u1", noop, online, undefined, sendUpdate);

    expect(result.updated).toBe(1);
    expect(readQueue("u1")).toHaveLength(0);
  });
});
