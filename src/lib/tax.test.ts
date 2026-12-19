import { beforeEach, describe, expect, it } from "vitest";
import { isTaxLine, rateOfTaxLine, rememberTaxNumber, rememberTaxRate, savedTaxNumber, savedTaxRate, taxAmount, taxCharge, taxLineName } from "./tax";

/**
 * الضريبة: ١٠٠٠ + ١٤٪ = سطر ١٤٠ والإجمالي ١١٤٠، والمرتجع بيرجع بالنسبة الأصلية، والطباعة فيها السطر
 * (السطر بيتطبع من `extra_charges` زي أي مصاريف إضافية).
 */
describe("الضريبة", () => {
  beforeEach(() => localStorage.clear());

  it("١٠٠٠ × ١٤٪ = ١٤٠، والاسم «ضريبة 14%»", () => {
    expect(taxAmount(1000, 14)).toBe(140);
    expect(taxCharge(1000, 14)).toEqual({ name: "ضريبة 14%", amount: 140 });
    expect(1000 + (taxCharge(1000, 14)?.amount ?? 0)).toBe(1140);
  });

  it("نسبة صفر = مفيش سطر خالص (مش سطر بصفر)", () => {
    expect(taxCharge(1000, 0)).toBeNull();
    expect(taxAmount(1000, 0)).toBe(0);
  });

  it("الكسر بيتقرب لقرشين، مش ستة", () => {
    expect(taxAmount(333.33, 14)).toBe(46.67);
  });

  it("المرتجع بيقرا نسبته من سطر الفاتورة الأصلية", () => {
    const line = taxCharge(1000, 14)!;
    expect(rateOfTaxLine(line.name)).toBe(14);
    expect(isTaxLine(line.name)).toBe(true);
    expect(isTaxLine("توصيل")).toBe(false);
    expect(rateOfTaxLine("ضريبة")).toBeNull();
  });

  it("النسبة الافتراضية بتتفتكر على الجهاز وتتمسح بالصفر", () => {
    expect(savedTaxRate()).toBe(0);
    rememberTaxRate(14);
    expect(savedTaxRate()).toBe(14);
    rememberTaxRate(0);
    expect(savedTaxRate()).toBe(0);
  });

  it("الرقم الضريبي على الجهاز، وفاضي لو مش متسجل", () => {
    expect(savedTaxNumber()).toBe("");
    rememberTaxNumber("123-456-789");
    expect(savedTaxNumber()).toBe("123-456-789");
    rememberTaxNumber("");
    expect(savedTaxNumber()).toBe("");
  });
});

describe("الضريبة على الورق", () => {
  it("سطر الضريبة بيتطبع في الفاتورة، والإجمالي شاملها", async () => {
    const { invoiceHtml } = await import("./share");
    const inv = {
      id: "i1", number: "1", invoice_type: "cash_sale", party_id: "c1", party_name: "عميل",
      subtotal: 1000, discount: 0, total: 1140, paid_amount: 0, notes: null, stock_applied: true,
      created_at: "2026-12-17T10:00:00Z",
      extra_charges: [{ name: "ضريبة 14%", amount: 140 }],
      invoice_items: [{ product_name: "شاي", unit: "قطعة", qty: 1, price: 1000, total: 1000, discount: 0, unit_factor: 1 }],
    } as unknown as import("./types").Invoice;
    const settings = { store_name: "شركة النور", currency: "ج.م", whatsapp_country_code: "20", language: "ar" } as unknown as import("./types").AppSettings;
    const html = invoiceHtml(inv, inv.invoice_items ?? [], settings, undefined, "a4");
    expect(html).toContain("ضريبة 14%");
    expect(html).toContain("140");
    expect(html).toContain("1,140");
  });

  // **التست القديم هنا اتشال** (١٩ ديسمبر ٢٠٢٦): كان اسمه «مرتجع مبني على فاتورة فيها ضريبة بياخد
  // نفس النسبة»، وكان بياخد النسبة من اسم السطر ويحسب `taxCharge` ويقارنها بـ١٤٠ هو كاتبه بنفسه.
  // مش بيلمس الشاشة ولا الـ`useEffect` — فكان بيفضل أخضر والمرتجع بيطلع من غير ضريبة.
  // الحارس الحقيقي: `src/lib/return-tax-on-screen.test.ts` (بيشتغل على نفس القرار اللي الشاشة
  // بتستخدمه: `reconcileTaxLine` + `returnTaxShare`).
});

/**
 * سطر ضريبة باسم تاني: «ضريبة القيمة المضافة» كان بيتعامل كسطر مصاريف عادي، فالتعديل/النسخ يضيف
 * «ضريبة 14%» جنبه — ١,٠٠٠ + ١٤٠ + ١٤٠ = ١,٢٨٠ بدل ١,١٤٠ (١٨ ديسمبر ٢٠٢٦).
 */
describe("a tax line with another name", () => {
  it("is still a tax line", () => {
    expect(isTaxLine("ضريبة القيمة المضافة")).toBe(true);
    expect(isTaxLine("VAT 14%")).toBe(true);
    expect(isTaxLine("توصيل")).toBe(false);
  });

  it("does not invent a rate it cannot read", () => {
    expect(rateOfTaxLine("ضريبة القيمة المضافة")).toBeNull();
    expect(rateOfTaxLine("VAT 14%")).toBe(14);
  });
});
