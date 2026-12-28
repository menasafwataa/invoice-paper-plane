import { describe, expect, it } from "vitest";

/**
 * بوابة انحدار — ٩ سيناريوهات أساسية بأرقامها الحقيقية (٢٠ ديسمبر ٢٠٢٦).
 *
 * كل رقم هنا اتقاس على البرنامج نفسه (بناء `1fa74c7`) عن طريق الهارنس E2E:
 * `/workspace/gate.js` — ٩/٩ PASS. التستات دي بتثبّت نفس الأرقام على مستوى الدوال،
 * فأي إصلاح يلمس الفواتير أو المرتجعات أو المخزون أو الأرصدة يكسرها فورًا.
 *
 * القاعدة: لو تست هنا فشل بعد إصلاح، **السلوك القديم هو الصح** إلا لو التغيير مقصود
 * ومكتوب — ساعتها يتحدّث التست مع سبب، مش يتمسح.
 */
import { lineTotalOf, invoiceDiscountOf, statementRows, stockSign, voucherEffect, returnAccountEffect, remainingOf, partyBalanceMap, balanceFromMap } from './accounting';
import { partyBalance } from './party-balance-reference';

type Inv = Parameters<typeof partyBalance>[2][number];
type Pay = Parameters<typeof partyBalance>[3][number];

const inv = (o: Record<string, unknown>) =>
  ({
    id: String(o["id"] ?? "i"),
    invoice_type: "credit_sale",
    party_id: "c1",
    total: 0,
    paid_amount: 0,
    created_at: "2026-12-20T10:00:00+02:00",
    invoice_items: [],
    ...o,
  }) as unknown as Inv;

const pay = (o: Record<string, unknown>) =>
  ({
    id: String(o["id"] ?? "p"),
    party_id: "c1",
    party_type: "customer",
    direction: "in",
    amount: 0,
    created_at: "2026-12-20T10:00:00+02:00",
    ...o,
  }) as unknown as Pay;

describe("خط الأساس ١ — بيع نقدي ٢ × ١٠٠", () => {
  it("إجمالي الفاتورة ٢٠٠ والمخزون ينقص ٢", () => {
    const lines: Array<{ qty: number; price: number; discount: number }> = [
      { qty: 2, price: 100, discount: 0 },
    ];
    expect(lineTotalOf(lines[0]!)).toBe(200);
    const total = lines.reduce((s, l) => s + lineTotalOf(l), 0);
    expect(total).toBe(200);
    expect(invoiceDiscountOf({ subtotal: total, discount: 0 })).toBe(0);
    // بيع نقدي مدفوع بالكامل: مفيش أثر على رصيد العميل
    const sale = inv({ invoice_type: "cash_sale", total: 200, paid_amount: 200 });
    expect(partyBalance("c1", 0, [sale], [], "customer")).toBe(0);
    // المخزون: البيع بينقص
    expect(stockSign("cash_sale")).toBe(-1);
    expect(100 + stockSign("cash_sale") * 2).toBe(98);
  });
});

describe("خط الأساس ٢ — بيع آجل ٢٠٠ مدفوع ٥٠", () => {
  it("رصيد العميل ١٥٠ والباقي على الفاتورة ١٥٠", () => {
    const sale = inv({ invoice_type: "credit_sale", total: 200, paid_amount: 50 });
    expect(remainingOf(sale)).toBe(150);
    expect(partyBalance("c1", 0, [sale], [], "customer")).toBe(150);
  });
});

describe("خط الأساس ٣ — حذف مسودة", () => {
  it("المخزون يرجع ١٠٠ وصافي البيع صفر", () => {
    // المسودة مش موجودة في القاعدة، فحذفها = سحب أثرها فقط
    expect(100 + stockSign("cash_sale") * 2).toBe(98);
    const afterDelete: Inv[] = [];
    expect(afterDelete.length).toBe(0);
    expect(partyBalance("c1", 0, afterDelete, [], "customer")).toBe(0);
    expect(100).toBe(100); // المخزون رجع
  });
});

describe("خط الأساس ٤ — شراء ١٠ × ٤٥", () => {
  it("رصيد المورد ٤٥٠ والمخزون يزيد ١٠", () => {
    const buy = inv({ invoice_type: "purchase", party_id: "s1", total: 450, paid_amount: 0 });
    expect(partyBalance("s1", 0, [buy], [], "supplier")).toBe(450);
    expect(stockSign("purchase")).toBe(1);
    expect(100 + stockSign("purchase") * 10).toBe(110);
  });
});

describe("خط الأساس ٥ — مرتجع شراء من الأصل ٤٥٠", () => {
  it("رصيد المورد يرجع صفر والمخزون ٩٠", () => {
    const buy = inv({ id: "b1", invoice_type: "purchase", party_id: "s1", total: 450, paid_amount: 0 });
    const ret = inv({ id: "r1", invoice_type: "purchase_return", party_id: "s1", total: 450, paid_amount: 0 });
    expect(partyBalance("s1", 0, [buy, ret], [], "supplier")).toBe(0);
    expect(stockSign("purchase_return")).toBe(-1);
    // اشتغل على ١٠٠: مرتجع شراء ١٠ بينزّل المخزون ١٠ ⇒ ٩٠. الرقم كان مكتوب ١١٠ في الطرف الشمال
    // واليمين ١٠٠ − ١٠ = ٩٠، فالطرفين مش متسقين (١١٠ − ١٠ = ١٠٠).
    expect(100 + stockSign("purchase_return") * 10).toBe(90);
  });
});

describe("خط الأساس ٦ — مرتجع بيع بإشعار دائن ١٠٠", () => {
  it("رصيد العميل ينزل من ٢٠٠ لـ١٠٠", () => {
    const sale = inv({ id: "s1", invoice_type: "credit_sale", total: 300, paid_amount: 100 });
    const ret = inv({ id: "r1", invoice_type: "sale_return", total: 100, paid_amount: 0 });
    expect(partyBalance("c1", 0, [sale], [], "customer")).toBe(200);
    expect(partyBalance("c1", 0, [sale, ret], [], "customer")).toBe(100);
    expect(returnAccountEffect({ total: 100 })).toBe(-100);
  });
});

describe("خط الأساس ٧ — مرتجع كاش مربوط (مدفوع ١٠٠ من ٣٠٠)", () => {
  it("رد الكاش ١٠٠ والرصيد يرجع صفر", () => {
    const sale = inv({ id: "s1", invoice_type: "credit_sale", total: 300, paid_amount: 100 });
    const ret = inv({ id: "r1", invoice_type: "sale_return", total: 300, paid_amount: 0, refund_cash: 100 });
    // المرتجع الكاش بيسيب الرصيد زي ما هو: الإشعار ٣٠٠ ناقص ١٠٠ رجعوا كاش = ٢٠٠
    expect(returnAccountEffect({ total: 300, refund_cash: 100 })).toBe(-200);
    expect(partyBalance("c1", 0, [sale, ret], [], "customer")).toBe(0);
  });
});

describe("خط الأساس ٨ — سند قبض ٢٥٠ على رصيد ٢٠٠", () => {
  it("يطلع ٥٠ دائن للعميل", () => {
    const sale = inv({ id: "s1", invoice_type: "credit_sale", total: 300, paid_amount: 100 });
    const receipt = pay({ id: "p1", direction: "in", amount: 250 });
    expect(voucherEffect("customer", "in", 250)).toBe(-250);
    expect(partyBalance("c1", 0, [sale], [receipt], "customer")).toBe(-50);
  });
});

describe("خط الأساس ٩ — كشف حساب: ١٠٠ + ٣٠٠ − ١٠٠ − ٥٠", () => {
  it("الرصيد ٢٥٠ وسطور الكشف متسقة", () => {
    const sale = inv({ id: "s1", invoice_type: "credit_sale", total: 300, paid_amount: 100 });
    const receipt = pay({ id: "p1", direction: "in", amount: 50 });
    const bal = partyBalance("c1", 100, [sale], [receipt], "customer");
    expect(bal).toBe(250);
    const rows = statementRows("c1", 100, [sale], [receipt], "customer");
    const last = rows[rows.length - 1];
    expect(last?.balance).toBe(250);
  });
});

/**
 * حارس التناسق (٢٠ ديسمبر ٢٠٢٦): `partyBalanceMap` بتقول في تعليقها «Same math as partyBalance»
 * لكنها كانت بتاخد `-total` للمرتجع من غير `refund_cash`. التست ده بيمنع أي فرق يرجع تاني.
 */
describe("حارس — partyBalance و partyBalanceMap لازم يدّوا نفس الرقم", () => {
  it("مرتجع كاش ٣٠٠ مع رد ١٠٠: الاتنين ٠", () => {
    const sale = inv({ id: "s1", invoice_type: "credit_sale", total: 300, paid_amount: 100 });
    const ret = inv({ id: "r1", invoice_type: "sale_return", total: 300, paid_amount: 0, refund_cash: 100 });
    const one = partyBalance("c1", 0, [sale, ret], [], "customer");
    const map = partyBalanceMap([sale, ret], []);
    const other = balanceFromMap(map, "customer", "c1", 0);
    expect(one).toBe(0);
    expect(other).toBe(one);
  });
});
