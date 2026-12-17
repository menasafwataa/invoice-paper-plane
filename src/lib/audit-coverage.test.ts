/**
 * «فحص الأرصدة» ما يفتيش على مشاكل ببيانات مش على الجهاز.
 *
 * لو بنود الفواتير مش منزّلة، الشاشة كانت بتقرا كل فاتورة كأنها «من غير بنود» وكل صنف كأنه «مفيش عليه
 * حركة» — عشرات إنذارات كدب على فلوس ومخزون سليم. ولو الأصناف نفسها مش منزّلة، الفحص كله بيبقى فاضي
 * ويطلع «مفيش مشاكل» وهو ما فحصش حاجة. الصح: يقول «الفحص مش كامل» ويقول إيه اللي ما افحصوش.
 */
import { describe, expect, it } from "vitest";
import { auditBooks, linesLookMissing } from "./balance-audit";
import type { Invoice, Product } from "./types";

const product = (id: string, qty: number): Product =>
  ({ id, name: `صنف ${id}`, unit: "قطعة", qty, min_qty: 0, cost_price: 10, sale_price: 15, code: null, unit2_name: null, unit2_factor: null, unit2_price: null, category_id: null, stopped_at: null, created_at: "2026-01-01T00:00:00Z" }) as unknown as Product;

const invoice = (id: string, items: Array<{ product_id: string; qty: number; price: number }>): Invoice =>
  ({
    id,
    number: id,
    invoice_type: "sale",
    party_id: "c1",
    total: items.reduce((s, it) => s + it.qty * it.price, 0),
    paid_amount: 0,
    discount: 0,
    created_at: "2026-02-01T00:00:00Z",
    invoice_items: items.map((it, i) => ({ ...it, id: `${id}-${i}`, invoice_id: id, unit_factor: 1 })),
  }) as unknown as Invoice;

describe("الفحص لما البنود مش على الجهاز", () => {
  const invoices = [invoice("i1", [{ product_id: "p1", qty: 0, price: 0 }])];
  const products = [product("p1", 5)];

  it("ما بيطلعش «فاتورة من غير بنود» ولا «رصيد بلا حركة» ولا «رصيد ≠ حركات»", () => {
    const result = auditBooks({ products, invoices: invoices.map((i) => ({ ...i, invoice_items: [] })) }, { lines: false, products: true, log: true });
    const kinds = new Set(result.issues.map((i) => i.kind));
    expect(kinds.has("invoice-no-lines")).toBe(false);
    expect(kinds.has("no-movements")).toBe(false);
    expect(kinds.has("stock-mismatch")).toBe(false);
  });

  it("بيقول إن الفحص ناقص وإيه اللي ما افحصوش", () => {
    const result = auditBooks({ products, invoices: invoices.map((i) => ({ ...i, invoice_items: [] })) }, { lines: false, products: true, log: true });
    expect(result.complete).toBe(false);
    expect(result.skipped).toContain("stock-mismatch");
    expect(result.skipped).toContain("invoice-no-lines");
  });

  it("لما الأصناف مش منزّلة ما بيقولش «مفيش مشاكل» كأنه فحص", () => {
    const result = auditBooks({ products: [], invoices }, { lines: true, products: false, log: true });
    expect(result.complete).toBe(false);
    // مفيش أي ملاحظة على الأصناف (مش على الجهاز)، والفحص بيقول إنه ناقص بدل «مفيش مشاكل».
    const productKinds = new Set(["negative-stock", "no-movements", "stock-mismatch"]);
    expect(result.issues.filter((i) => productKinds.has(i.kind))).toEqual([]);
    expect(result.skipped).toContain("stock-mismatch");
  });

  it("لما كل حاجة على الجهاز، الفحص كامل وبيطلع المشاكل عادي", () => {
    const result = auditBooks(
      { products, invoices: [invoice("i1", [{ product_id: "p1", qty: 1, price: 15 }])] },
      { lines: true, products: true, log: true },
    );
    expect(result.complete).toBe(true);
    expect(result.skipped).toEqual([]);
    expect(result.issues.map((i) => i.kind)).toContain("stock-mismatch");
  });
});

describe("هل البنود مش على الجهاز؟", () => {
  const inv = (id: string, items: Array<{ product_id: string; qty: number; price: number }>) =>
    ({
      id,
      number: id,
      invoice_type: "sale",
      party_id: "c1",
      total: 100,
      paid_amount: 0,
      created_at: "2026-02-01T00:00:00Z",
      invoice_items: items.map((it, i) => ({ ...it, id: `${id}-${i}`, invoice_id: id, unit_factor: 1 })),
    }) as unknown as Invoice;

  it("كل الفواتير بلا بنود ⇒ البنود مش على الجهاز", () => {
    expect(linesLookMissing([inv("i1", []), inv("i2", [])])).toBe(true);
  });

  it("فاتورة واحدة بلا بنود وسط فواتير عندها بنود ⇒ البنود موجودة والملاحظة حقيقية", () => {
    expect(linesLookMissing([inv("i1", []), inv("i2", [{ product_id: "p1", qty: 1, price: 10 }])])).toBe(false);
  });

  it("فاتورة واحدة على الجهاز ⇒ مش كفاية للحكم", () => {
    expect(linesLookMissing([inv("i1", [])])).toBe(false);
    expect(linesLookMissing([])).toBe(false);
  });
});
