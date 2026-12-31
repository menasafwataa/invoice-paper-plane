import { describe, expect, it } from "vitest";
import { profitRanking, profitIsUnknown } from "./profit-rank";
import type { Invoice, InvoiceItem, Product } from "./types";
import { saveLicense } from "./license";

// الدالتين دول من التقارير المتقدمة (مدفوعة) والقفل جوه الدالة نفسها، فالاختبار بيدخل بترخيص ساري.
beforeEach(() => {
  saveLicense({ code: "V2.201227525066.2099-12-31.TEST", expires: "2099-12-31", phone: "201227525066", device: "test" });
});

const line = (o: Partial<InvoiceItem>): InvoiceItem =>
  ({
    product_id: "p1",
    product_name: "صنف",
    unit: "قطعة",
    qty: 1,
    price: 100,
    total: 100,
    discount: 0,
    unit_cost: 60,
    unit_factor: 1,
    ...o,
  }) as InvoiceItem;

const inv = (o: Partial<Invoice>): Invoice =>
  ({
    id: o.id ?? Math.random().toString(36),
    number: null,
    invoice_type: "cash_sale",
    party_id: "c1",
    party_name: "عميل",
    party_phone: null,
    subtotal: 0,
    discount: 0,
    total: 0,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-11-10T10:00:00Z",
    ...o,
  }) as Invoice;

const prod = (id: string, cost: number): Product => ({ id, cost_price: cost }) as Product;

const win = { from: "2026-11-01", to: "2026-11-30" };

describe("profit ranking", () => {
  it("orders items by profit, highest first, not by revenue", () => {
    // A makes 40 on one sale, B makes 60 across two: B wins even though A's line is bigger.
    const invoices = [
      // معرّف صنف مختلف لكل اسم: التجميع بقى بالـ`product_id`، فالـfixture لازم يعطي كل صنف معرّفه.
      inv({ id: "i1", invoice_items: [line({ product_id: "pa", product_name: "أ", total: 100, unit_cost: 60 })] }),
      inv({
        id: "i2",
        invoice_items: [
          line({ product_id: "pb", product_name: "ب", total: 100, unit_cost: 70 }),
          line({ product_id: "pb", product_name: "ب", total: 100, unit_cost: 70 }),
        ],
      }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    expect(rank.items.map((r) => r.name)).toEqual(["ب", "أ"]);
    expect(rank.items[0]!.profit).toBe(60);
    expect(rank.items[1]!.profit).toBe(40);
    // The card's winner is the first row of the same list.
    expect(rank.items[0]!.name).toBe("ب");
  });

  it("counts only the picked period, end day included", () => {
    const invoices = [
      inv({ id: "in", created_at: "2026-11-30T12:00:00", invoice_items: [line({ product_name: "داخل", total: 100, unit_cost: 60 })] }),
      inv({ id: "out", created_at: "2026-12-01T12:00:00", invoice_items: [line({ product_name: "بره", total: 900, unit_cost: 0 })] }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    expect(rank.items.map((r) => r.name)).toEqual(["داخل"]);
    expect(rank.invoices.map((r) => r.id)).toEqual(["in"]);
  });

  it("subtracts a sale return from the item and from the invoice it came from", () => {
    const invoices = [
      inv({ id: "sale", number: "S-12", created_at: "2026-11-10T10:00:00Z", invoice_items: [line({ product_name: "أ", qty: 5, total: 500, unit_cost: 60 })] }),
      inv({ id: "ret", invoice_type: "sale_return", ref_invoice_id: "sale", created_at: "2026-11-12T10:00:00Z", invoice_items: [line({ product_name: "أ", qty: 1, total: 100, unit_cost: 60 })] }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    // 5 × (100 − 60) = 200, less 1 × (100 − 60) = 40.
    expect(rank.items[0]!.profit).toBe(160);
    expect(rank.items[0]!.units).toBe(4);
    // One row for the sale, holding the return's effect: 200 − 40.
    expect(rank.invoices).toHaveLength(1);
    expect(rank.invoices[0]!.id).toBe("sale");
    expect(rank.invoices[0]!.profit).toBe(160);
    /**
     * **الرقم المعروض هو الرقم المخزّن، كامل** (٣١ ديسمبر ٢٠٢٦، قرار مينا): فواتيره مترقّمة زي
     * `L-CS-16730` والورق المطبوع شايل الرقم كامل — شاشة بتقصّره بتخلّيه يدوّر على رقم مش موجود على
     * الورقة. فالتسمية بتلزق `number` زي ما هو (`profit-rank.ts:200`)، واللي بيتقصّ هو الرقم اللي
     * المستخدم يشوفه، مش اللي في القاعدة.
     */
    expect(rank.invoices[0]!.label).toBe("#S-12 — عميل");
  });

  it("leaves a line with no cost out of the ranking instead of calling the whole sale profit", () => {
    const invoices = [
      inv({ id: "a", invoice_items: [line({ product_name: "مسعّر", total: 100, unit_cost: 60 })] }),
      inv({ id: "b", invoice_items: [line({ product_name: "من غير تكلفة", total: 5000, unit_cost: 0 })] }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    expect(rank.items.map((r) => r.name)).toEqual(["مسعّر"]);
  });

  it("never reads the item's card cost: the line shows as «بلا تكلفة» and its profit stays out", () => {
    const it = line({ product_name: "بكارت", total: 100, unit_cost: 0 });
    const rank = profitRanking([inv({ id: "a", invoice_items: [it] })], [prod("p1", 70)], "custom", win)!;
    // البند ظاهر ومتوسّم بدل ما يختفي بصمت، وربحه مش داخل في رقم الربح.
    expect(rank.items.map((r) => r.name)).toEqual(["بكارت"]);
    expect(rank.items[0]!.uncosted).toBe(true);
    expect(rank.items[0]!.profit).toBe(0);
    expect(rank.totalProfit).toBe(0);
    expect(it.unit_cost).toBe(0);
  });

  it("ranks invoices by profit, discount and extras included", () => {
    const invoices = [
      inv({ id: "big", number: "S-1", invoice_items: [line({ product_name: "أ", total: 300, unit_cost: 60 })], discount: 200 }),
      inv({ id: "small", number: "S-2", invoice_items: [line({ product_name: "أ", total: 200, unit_cost: 60 })] }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    // big: 240 − 200 = 40; small: 140. The smaller invoice wins.
    expect(rank.invoices.map((r) => r.id)).toEqual(["small", "big"]);
    expect(rank.invoices[0]!.profit).toBe(140);
  });

  it("says nothing when the period has no sales", () => {
    const rank = profitRanking([inv({ id: "x", created_at: "2026-01-01T10:00:00Z", invoice_items: [line({})] })], [], "custom", win)!;
    expect(rank.items).toEqual([]);
    expect(rank.invoices).toEqual([]);
  });

  it("respects «الكل» — every sale, no window", () => {
    const invoices = [
      inv({ id: "old", created_at: "2025-01-01T10:00:00Z", invoice_items: [line({ product_name: "قديم", total: 100, unit_cost: 60 })] }),
      inv({ id: "new", created_at: "2026-11-10T10:00:00Z", invoice_items: [line({ product_name: "جديد", total: 100, unit_cost: 60 })] }),
    ];
    const rank = profitRanking(invoices, [], "all", null)!;
    expect(rank.invoices).toHaveLength(2);
  });
});

describe("ربح الصنف = ربحه في شاشة الأرباح", () => {
  it("خصم الفاتورة بيتوزّع على البنود، فالترتيب والأرباح يقولوا نفس الرقم", () => {
    // فاتورة آجل ٥ × ١٣٠ = ٦٥٠ وخصم فاتورة ٥٠ (الإجمالي ٦٠٠). الترتيب كان بيقرا ربح السطر لوحده
    // (٦٥٠ − ٣٠٠ = ٣٥٠) وشاشة الأرباح بتقرا بعد نصيب البند من الخصم (٣٠٠). نفس الصنف، نفس الفترة.
    const sale = inv({
      id: "s",
      invoice_type: "credit_sale",
      subtotal: 650,
      discount: 50,
      total: 600,
      invoice_items: [line({ product_name: "أ", qty: 5, price: 130, total: 650, unit_cost: 60 })],
    });
    const rank = profitRanking([sale], [], "all", null)!;
    expect(rank.items[0]!.profit).toBe(300);
    expect(rank.invoices[0]!.profit).toBe(300);
  });

  it("ومع مرتجع بيرجع نصيبه من خصم الفاتورة الأصلية", () => {
    const sale = inv({
      id: "s",
      invoice_type: "credit_sale",
      subtotal: 650,
      discount: 50,
      total: 600,
      invoice_items: [line({ product_name: "أ", qty: 5, price: 130, total: 650, unit_cost: 60 })],
    });
    const ret = inv({
      id: "r",
      invoice_type: "sale_return",
      ref_invoice_id: "s",
      created_at: "2026-11-12T10:00:00Z",
      invoice_items: [line({ product_name: "أ", qty: 1, price: 130, total: 130, unit_cost: 60 })],
    });
    const rank = profitRanking([sale, ret], [], "all", null)!;
    // نصيب المرتجع من الخصم = ٥٠ × (١٣٠ ÷ ٦٥٠) = ١٠ → ربحه ٧٠ − ١٠ = ٦٠، والصنف ٣٠٠ − ٦٠ = ٢٤٠.
    expect(rank.items[0]!.profit).toBe(240);
    expect(rank.invoices[0]!.profit).toBe(240);
  });
});

describe("the lines it leaves out", () => {
  it("counts the lines with no cost, and what they sold for, instead of being quietly short", () => {
    const withCost = inv({ id: "a", invoice_items: [line({ product_name: "أ", unit_cost: 60 })] });
    const noCost = inv({ id: "b", invoice_items: [line({ product_name: "ب", unit_cost: null }), line({ product_name: "ج", unit_cost: 0 })] });
    const rank = profitRanking([withCost, noCost], [prod("p1", 0)], "all", null)!;
    expect(rank.skippedLines).toBe(2);
    expect(rank.skippedSales).toBe(200);
    // The costed item is still ranked; the two without a cost are not counted as pure profit.
    expect(rank.items.map((r) => r.name)).toEqual(["أ"]);
  });
});

describe("الربح مش معروف مش صفر", () => {
  it("صفر مع بنود من غير تكلفة = مش معروف", () => {
    expect(profitIsUnknown(0, 3)).toBe(true);
  });
  it("صفر من غير بنود ناقصة = صفر حقيقي", () => {
    expect(profitIsUnknown(0, 0)).toBe(false);
  });
  it("ربح موجب مع بنود ناقصة = مجهول كمان (قرار الوالد، ٢٧ ديسمبر ٢٠٢٦)", () => {
    // القاعدة القديمة كانت بتعتبر الموجب «معروف» — والنتيجة رقم قاطع مبني على تكلفة ناقصة.
    expect(profitIsUnknown(120.5, 2)).toBe(true);
  });
});
