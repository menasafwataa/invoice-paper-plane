/**
 * مراجعة الحسابات والضريبة والتحصيلات والأرصدة — حراس على العيوب اللي اتقاست بالأرقام.
 *
 * كل تست هنا **بيفشل على الكود الحالي** وبينجح بعد الإصلاح، واسمه فيه رقم العيب والرقم قبل/بعد
 * عشان اللي يصلح يعرف هو بيقفل إيه بالظبط. اللي مش متغطي بدالة (منطق جوه شاشة) محروس بقراءة
 * الشاشة نفسها — نفس طريقة `tax-wiring.test.ts` في الريبو.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { statementRows, directionOf, documentProfit, buildReport, invoiceBalance } from './accounting';
import { partyBalance } from './party-balance-reference';
import { taxCharge, taxAmount, rateOfTaxLine } from "./tax";
import { seedReturnLines } from "./return-lines";
import { lastSupplierPurchasePrices } from "./purchase-price";
import { applyPromotions } from "./promotions";
import type { Invoice, InvoiceItem, Payment, Promotion } from "./types";

const read = (p: string) => readFileSync(resolve(process.cwd(), p), "utf8");
const r2 = (n: number) => Math.round(n * 100) / 100;

const line = (o: Partial<InvoiceItem> = {}): InvoiceItem =>
  ({
    product_id: "p1",
    product_name: "شاي",
    unit: "قطعة",
    qty: 10,
    price: 100,
    discount: 0,
    total: 1000,
    unit_factor: 1,
    unit_cost: 60,
    ...o,
  }) as InvoiceItem;

const invoice = (o: Partial<Invoice> & { id: string; invoice_type: Invoice["invoice_type"]; total: number }): Invoice =>
  ({
    party_id: "c1",
    party_name: "عميل",
    created_at: "2026-12-17T10:00:00.000Z",
    paid_amount: 0,
    subtotal: o.total,
    discount: 0,
    extra_charges: [],
    extra_total: 0,
    number: o.id,
    invoice_items: [],
    ...o,
  }) as unknown as Invoice;

describe("١) المرتجع ما بياخدش خصم الفاتورة الأصلية (كامل: −100 بدل 0 · نصي: 400 بدل 450)", () => {
  it("شاشة الفاتورة بتاخد الخصم من الفاتورة الأصلية للمرتجع، وبنسبة قيمة المرتجع", () => {
    const screen = read("src/routes/_authenticated/new-invoice.tsx");
    // الإصلاح اتعمل في الاشتقاق مش في التهيئة (تهيئة الخصم من `source` كانت بتدي المرتجع الجزئي
    // **كل** خصم الأصل: ٤٠٠ بدل ٤٥٠). الاشتقاق بيحسب نصيب المرتجع من نسبة قيمته.
    const share = screen.slice(screen.indexOf("returnDiscountShare"), screen.indexOf("const discountValue"));
    expect(share).toContain("source");
    expect(share).toMatch(/source\.invoice_items|source\.discount/);
    expect(share).toMatch(/subtotal\s*\/\s*origSubtotal/);
    // والقيمة النهائية بتستخدمه.
    expect(screen).toMatch(/returnDiscountShare\s*!==\s*null/);
  });

  it("مرتجع كامل لفاتورة عليها خصم بيقفل الرصيد على صفر (مش −100)", () => {
    const sale = invoice({ id: "s1", invoice_type: "credit_sale", subtotal: 1000, discount: 100, total: 900, invoice_items: [line()] });
    const lines = seedReturnLines(sale, new Map([["p1", 10]]), () => 60);
    const sub = r2(lines.reduce((s, l) => s + Number(l.total), 0));
    // القاعدة المطلوبة: نصيب المرتجع من خصم الأصل = خصم الأصل × قيمة المرتجع ÷ قيمة الأصل
    const share = r2(100 * (sub / 1000));
    const ret = invoice({
      id: "r1",
      invoice_type: "sale_return",
      subtotal: sub,
      discount: share,
      total: r2(sub - share),
      ref_invoice_id: "s1",
      created_at: "2026-12-17T11:00:00.000Z",
      invoice_items: lines,
    });
    expect(partyBalance("c1", 0, [sale, ret], [], "customer")).toBe(0);
    const rep = buildReport([sale, ret], [], [], "all", new Date("2026-12-18T00:00:00Z"));
    expect(r2(rep.sales - rep.returns)).toBe(0);
    // والربح بيتشال بالكامل في الحالتين
    expect(r2(rep.grossProfit)).toBe(0);
  });

  it("مرتجع نصي على فاتورة بخصم: الرصيد 450 مش 400", () => {
    const sale = invoice({ id: "s2", invoice_type: "credit_sale", subtotal: 1000, discount: 100, total: 900, invoice_items: [line()] });
    const lines = seedReturnLines(sale, new Map([["p1", 5]]), () => 60);
    const sub = r2(lines.reduce((s, l) => s + Number(l.total), 0)); // 500
    const share = r2(100 * (sub / 1000)); // 50
    const ret = invoice({ id: "r2", invoice_type: "sale_return", subtotal: sub, discount: share, total: r2(sub - share), ref_invoice_id: "s2", created_at: "2026-12-17T11:00:00.000Z", invoice_items: lines });
    expect(partyBalance("c1", 0, [sale, ret], [], "customer")).toBe(450);
  });
});

describe("٢) نسبة ضريبة المرتجع بتيجي من الفاتورة الأصلية (0% ⇒ 140 لسه على العميل)", () => {
  // **ملغي بقرار مينا:** الضريبة اتشالت، فمفيش نسبة تتقرا ولا ذاكرة نسبة. السطر القديم بيفضل بمبلغه.
  it.skip("شاشة الفاتورة بتقرا النسبة من سطر ضريبة الأصل، مش من ذاكرة الجهاز", () => {
    const screen = read("src/routes/_authenticated/new-invoice.tsx");
    const init = screen.slice(screen.indexOf("const [taxRate, setTaxRate]"), screen.indexOf("const [paid, setPaid]"));
    expect(init).toContain("source");
  });

  it("مرتجع كامل لفاتورة عليها ١٤٪ بيقفل الرصيد على صفر", () => {
    const tax = taxCharge(1000, 14)!;
    const sale = invoice({ id: "s3", invoice_type: "credit_sale", subtotal: 1000, extra_charges: [tax], extra_total: 140, total: 1140, invoice_items: [line()] });
    const lines = seedReturnLines(sale, new Map([["p1", 10]]), () => 60);
    const sub = r2(lines.reduce((s, l) => s + Number(l.total), 0)); // 1000
    // النسبة من الأصل (14%) — لو اتقرت من ذاكرة الجهاز وطلعت صفر، الـ140 تفضل على العميل
    const rate = rateOfTaxLine(String(tax.name)) ?? 0;
    const t = taxCharge(sub, rate);
    const ret = invoice({ id: "r3", invoice_type: "sale_return", subtotal: sub, total: r2(sub + (t?.amount ?? 0)), extra_charges: t ? [t] : [], extra_total: t?.amount ?? 0, ref_invoice_id: "s3", created_at: "2026-12-17T11:00:00.000Z", invoice_items: lines });
    expect(partyBalance("c1", 0, [sale, ret], [], "customer")).toBe(0);
  });
});

describe("٣) إرجاع الكاش مرتجع: قبض 10,000 وصرف 1,140 — مش قبض 8,860 وصرف 0", () => {
  it("سند الصرف ما بيتحسبش في كارت «قبض» بمبلغ سالب", () => {
    const refund = {
      id: "pay1",
      party_type: "customer",
      party_id: "c1",
      party_name: "عميل",
      amount: -1140,
      direction: "in",
      created_at: "2026-12-17T11:00:00.000Z",
      method: "cash",
    } as unknown as Payment;
    const receipt = { ...refund, id: "pay2", amount: 10000, created_at: "2026-12-17T09:00:00.000Z" } as Payment;
    const rows = [receipt, refund];
    // كشف الحساب بيسميه «سند صرف» — الشاشة لازم تجمع بنفس القاعدة
    const statement = statementRows("c1", 0, [], rows, "customer");
    const refundRow = statement.find((r) => r.paymentId === "pay1")!;
    expect(refundRow.label).toBe("سند صرف");
    // والقاعدة اللي شاشة السندات لازم تتبعها: الفلوس اللي خرجت بتبان في «صرف»
    const out = rows.filter((p) => p.amount < 0 || directionOf(p) === "out").reduce((s, p) => s + Math.abs(Number(p.amount)), 0);
    expect(r2(out)).toBe(1140);
    const screen = read("src/routes/_authenticated/payments.tsx");
    const inTotal = screen.slice(screen.indexOf("const inTotal"), screen.indexOf("const typeLabel"));
    expect(inTotal).not.toBe("");
    expect(inTotal).toMatch(/amount\)?\s*<\s*0|voucherEffect|moneyIn/);
  });
});

describe("٤) سند مربوط بفاتورة معينة: الباقي من الفاتورة 600 مش 1,000", () => {
  it("invoiceBalance بيخصم السندات المربوطة بالفاتورة من الباقي", () => {
    const inv = invoice({ id: "s4", invoice_type: "credit_sale", subtotal: 1000, total: 1000, paid_amount: 0, invoice_items: [line()] });
    const linked = { id: "v1", party_type: "customer", party_id: "c1", amount: 400, direction: "in", created_at: "2026-12-17T11:00:00.000Z", invoice_id: "s4" } as unknown as Payment;
    const bal = invoiceBalance(inv, 0, [inv], [linked], "customer");
    expect(bal.current).toBe(600);
    expect(bal.remaining).toBe(600);
  });
});


describe("٥) خصم النسبة لازم يتحفظ كنسبة (تعديل +500: 1350 مش 1400)", () => {
  it("save_invoice و NewInvoice بيكتبوا discount_kind/discount_pct", () => {
    const data = read("src/lib/data.ts");
    expect(data).toContain("discount_kind");
    // الإصلاح اتعمل في ميجريشن جديدة (الجسمين منقولين حرفيًا من `20261211010000` + سطرين)،
    // والميجريشن القديمة مطبَّقة ومينفعش تتعدّل.
    const sql = read("supabase/migrations/20261219106000_invoice_discount_kind_save.sql");
    expect(sql).toContain("discount_kind");
    expect(sql).toContain("discount_pct");
    // والعمودين فعلاً بيتكتبوا في UPDATE الاتنين، مش في DECLARE بس.
    expect(sql.match(/discount_kind = v_dkind, discount_pct = v_dpct/g)?.length).toBe(2);
  });
});

describe("٦) تكلفة البند اللي بتتملى من شراء بالكرتونة: 20 للقطعة مش 240", () => {
  it("fill_missing_line_costs_batch بتقسم على معامل وحدة الشراء", () => {
    const sql = read("supabase/migrations/20261207090000_line_cost_item_fallback.sql");
    const step1 = sql.slice(sql.indexOf("set unit_cost = c.cost"), sql.indexOf("-- ٢)"));
    expect(step1).toMatch(/pc\.unit_factor/);
  });
});

describe("٧) نسبة الضريبة في اسم السطر: 14.375% تفضل 14.375 (مش 14.38)", () => {
  it("اسم سطر الضريبة بيرجع نفس النسبة اللي اتحسب بيها المبلغ", () => {
    const charged = taxCharge(10000, 14.375)!;
    expect(rateOfTaxLine(charged.name)).toBe(14.375);
    expect(taxAmount(10000, rateOfTaxLine(charged.name)!)).toBe(charged.amount);
  });
});

describe("٨) سعر الشراء المقترح = الصافي المدفوع (90 مش 100)", () => {
  it("آخر سعر شراء بيخصم خصم السطر", () => {
    const purchase = invoice({
      id: "p1",
      invoice_type: "purchase",
      total: 900,
      party_id: "sup1",
      invoice_items: [line({ qty: 10, price: 100, discount: 10, total: 900 })],
    });
    const map = lastSupplierPurchasePrices("sup1", [purchase]);
    expect(map.get("p1")?.price).toBe(90);
  });
});

describe("٩) سطر «منها عروض الكميات» على الفاتورة = خصم فعلي مش قيمة الهدية", () => {
  it("بند الهدية (سعر 0) مش بيتحسب خصم داخل أسعار البنود", () => {
    const items = [line()] as InvoiceItem[];
    const promos = [{ id: "pr1", product_id: "p1", name: "10+ هدية", kind: "bonus", min_qty: 10, value: 1, active: true }] as unknown as Promotion[];
    const out = applyPromotions(items, promos, new Map([["p1", { unit: "قطعة" }]]), "2026-12-18");
    const subtotal = r2(out.reduce((s, i) => s + Number(i.total), 0));
    const promoInsidePrices = r2(
      out.filter((i) => i.promo_kind !== "bonus").reduce((s, i) => s + (Number(i.promo_discount) || 0), 0),
    );
    expect(subtotal).toBe(1000);
    expect(promoInsidePrices).toBe(0); // الهدية قيمتها 100 لكنها مش خصم في الإجمالي
    const inv = invoice({ id: "s9", invoice_type: "credit_sale", subtotal, total: subtotal, invoice_items: out });
    const rep = buildReport([inv], [], [], "all", new Date("2026-12-18T12:00:00Z"));
    expect(rep.promoDiscounts).toBe(0);
    expect(rep.bonusValue).toBe(100);
    expect(r2(documentProfit(inv).total)).toBe(400);
  });
});
