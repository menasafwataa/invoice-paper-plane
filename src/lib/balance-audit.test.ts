import { describe, expect, it } from "vitest";
import { auditBooks } from "./balance-audit";
import type { Invoice, Product } from "./types";

/**
 * «فحص الأرصدة»: قراءة بس، بتشتغل على بيانات الجهاز، وبتطلّع قايمة مشاكل مصنّفة.
 * مينا (١٧ ديسمبر ١٢:٤١): «ترجع كل الفواتير وتريح حركه الأصناف عشان لو في حاجة غلط تانية تتظبط».
 */
const p = (id: string, name: string, qty: number, unit = "قطعة"): Product =>
  ({ id, name, unit, qty, cost_price: 10, sale_price: 20, min_qty: 0, code: null }) as unknown as Product;

const inv = (id: string, type: string, total: number, at: string, lines: Array<{ qty: number; price: number; total?: number; pid?: string; promo?: boolean }>, party = "عميل أ"): Invoice =>
  ({
    id,
    number: Number(id.replace(/\D/g, "")),
    invoice_type: type,
    party_name: party,
    created_at: at,
    total,
    discount: 0,
    extra_total: 0,
    stock_applied: true,
    invoice_items: lines.map((l, i) => ({
      id: `${id}-l${i}`,
      product_id: l.pid ?? "p1",
      product_name: "صنف",
      unit: "قطعة",
      qty: l.qty,
      price: l.price,
      total: l.total ?? l.qty * l.price,
      unit_factor: 1,
      promo_kind: l.promo ? "bonus" : null,
    })),
  }) as unknown as Invoice;

describe("فحص الأرصدة", () => {
  it("صنف رصيده ≠ مجموع حركاته: بيطلع بالفرق والوحدة", () => {
    const r = auditBooks({
      products: [p("p1", "استربس اطياب", 7)],
      invoices: [inv("i1", "purchase", 100, "2026-12-10T10:00:00Z", [{ qty: 10, price: 10 }])],
    });
    const m = r.issues.find((i) => i.kind === "stock-mismatch");
    expect(m).toBeTruthy();
    expect(m!.title).toContain("استربس اطياب");
    expect(m!.detail).toContain("10 قطعة");
    expect(m!.detail).toContain("−3 قطعة");
  });

  it("رصيد سالب", () => {
    const r = auditBooks({ products: [p("p1", "صنف", -5)], invoices: [] });
    expect(r.byKind["negative-stock"]).toBe(1);
    expect(r.issues.find((i) => i.kind === "negative-stock")!.detail).toContain("−5 قطعة");
  });

  it("صنف له رصيد ومفيش له أي حركة", () => {
    const r = auditBooks({ products: [p("p1", "صنف", 12)], invoices: [] });
    expect(r.byKind["no-movements"]).toBe(1);
  });

  it("فاتورة من غير بنود", () => {
    const r = auditBooks({ products: [], invoices: [inv("i1", "cash_sale", 500, "2026-12-10T10:00:00Z", [])] });
    expect(r.byKind["invoice-no-lines"]).toBe(1);
  });

  it("فاتورة إجماليها ≠ مجموع بنودها", () => {
    const r = auditBooks({
      products: [],
      invoices: [inv("i1", "cash_sale", 500, "2026-12-10T10:00:00Z", [{ qty: 2, price: 100 }])],
    });
    expect(r.byKind["invoice-total-mismatch"]).toBe(1);
    expect(r.issues.find((i) => i.kind === "invoice-total-mismatch")!.detail).toContain("300");
  });

  it("فواتير مشتبهة: نفس الطرف + نفس الإجمالي + نفس اليوم (مش «مكررة»)", () => {
    const r = auditBooks({
      products: [],
      invoices: [
        inv("i1", "cash_sale", 200, "2026-12-10T10:00:00Z", [{ qty: 2, price: 100 }]),
        inv("i2", "cash_sale", 200, "2026-12-10T18:00:00Z", [{ qty: 2, price: 100 }]),
      ],
    });
    const dup = r.issues.filter((i) => i.kind === "duplicate-suspect");
    expect(dup).toHaveLength(2);
    expect(dup[0]!.detail).toContain("مشتبهة");
    expect(dup[0]!.detail).not.toContain("مكررة");
  });

  it("بند بكمية صفر أو سعر صفر (بند الهدية مش مشكلة)", () => {
    const r = auditBooks({
      products: [],
      invoices: [
        inv("i1", "cash_sale", 0, "2026-12-10T10:00:00Z", [
          { qty: 0, price: 100 },
          { qty: 1, price: 0 },
          { qty: 1, price: 0, promo: true },
        ]),
      ],
    });
    expect(r.byKind["zero-line"]).toBe(2);
  });

  it("سجل الحركات بيدخل في «مجموع الحركات»: جرد ١٠→٧ مع شراء ١٠ يفسّر رصيد ١٧", () => {
    const r = auditBooks({
      products: [p("p1", "صنف", 17)],
      invoices: [inv("i1", "purchase", 100, "2026-12-10T10:00:00Z", [{ qty: 10, price: 10 }])],
      log: [{ product_id: "p1", qty_before: 10, qty_after: 7 }],
    });
    expect(r.byKind["stock-mismatch"]).toBe(1); // 10 + (−3) = 7 والرصيد 17
    expect(r.issues.find((i) => i.kind === "stock-mismatch")!.detail).toContain("سجل");
  });

  it("فاتورتين شراء بنفس المورد والمبلغ والكميات = مشتبهة (وبكميات مختلفة = لأ)", () => {
    const same = auditBooks({
      products: [],
      invoices: [
        inv("i1", "purchase", 200, "2026-12-10T10:00:00Z", [{ qty: 2, price: 100 }], "مورد أ"),
        inv("i2", "purchase", 200, "2026-12-10T15:00:00Z", [{ qty: 2, price: 100 }], "مورد أ"),
      ],
    });
    expect(same.byKind["duplicate-suspect"]).toBe(2);
    expect(same.issues.find((i) => i.kind === "duplicate-suspect")!.detail).toContain("purchase");

    const diffQty = auditBooks({
      products: [],
      invoices: [
        inv("i1", "purchase", 200, "2026-12-10T10:00:00Z", [{ qty: 2, price: 100 }], "مورد أ"),
        inv("i2", "purchase", 200, "2026-12-10T15:00:00Z", [{ qty: 1, price: 200 }], "مورد أ"),
      ],
    });
    expect(diffQty.byKind["duplicate-suspect"]).toBe(0);
  });

  it("تشابه عبر الأيام: نفس المورد والمبلغ والكميات في يومين مختلفين = «للمراجعة» مع فرق الأيام", () => {
    const r = auditBooks({
      products: [],
      invoices: [
        inv("i1", "purchase", 1580, "2026-12-10T12:00:00Z", [{ qty: 10, price: 158 }], "مورد أ"),
        inv("i2", "purchase", 1580, "2026-12-15T12:00:00Z", [{ qty: 10, price: 158 }], "مورد أ"),
      ],
    });
    expect(r.byKind["duplicate-suspect"]).toBe(2);
    const d = r.issues.find((i) => i.kind === "duplicate-suspect")!;
    expect(d.detail).toContain("للمراجعة");
    expect(d.detail).toContain("فرق 5 يوم");
  });

  it("نفس اليوم بيفضل «مشتبهة»", () => {
    const r = auditBooks({
      products: [],
      invoices: [
        inv("i1", "purchase", 200, "2026-12-10T10:00:00Z", [{ qty: 2, price: 100 }], "مورد أ"),
        inv("i2", "purchase", 200, "2026-12-10T15:00:00Z", [{ qty: 2, price: 100 }], "مورد أ"),
      ],
    });
    expect(r.issues.find((i) => i.kind === "duplicate-suspect")!.detail).toContain("مشتبهة");
  });

  it("ملخص فوق: عدد الأصناف والفواتير وكل نوع", () => {
    const r = auditBooks({ products: [p("p1", "صنف", -5)], invoices: [inv("i1", "cash_sale", 0, "2026-12-10T10:00:00Z", [])] });
    expect(r.counts.products).toBe(1);
    expect(r.counts.invoices).toBe(1);
    expect(r.summary).toContain("1 صنف");
    expect(r.summary).toContain("1 فاتورة");
    expect(r.text).toContain("فحص الأرصدة");
  });

  // قسم «الأرصدة الافتتاحية»: الكمية اللي في الصنف من غير ما الفواتير والسجل يفسّروها.
  it("رصيد افتتاحي مسجّل في السجل: بيتعرض بكميته وتاريخه ومن غير حركات تانية", () => {
    const r = auditBooks({
      products: [p("p1", "شاي", 50)],
      invoices: [],
      log: [{ product_id: "p1", qty_before: 0, qty_after: 50, kind: "opening", created_at: "2026-12-01T09:00:00Z" }],
    });
    expect(r.openings).toHaveLength(1);
    expect(r.openings[0]!.productId).toBe("p1");
    expect(r.openings[0]!.qty).toBe(50);
    expect(r.openings[0]!.at).toBe("2026-12-01T09:00:00Z");
    expect(r.openings[0]!.noOtherMovements).toBe(true);
    expect(r.openingTotals).toEqual({ count: 1, qty: 50 });
  });

  it("من غير سطر افتتاحي: الفرق بين الرصيد وحركات الفواتير بيتعرض كرصيد افتتاحي", () => {
    const r = auditBooks({
      products: [p("p1", "شاي", 30)],
      invoices: [inv("i1", "purchase", 100, "2026-12-10T10:00:00Z", [{ qty: 10, price: 10 }])],
    });
    expect(r.openings).toHaveLength(1);
    expect(r.openings[0]!.qty).toBe(20);
    expect(r.openings[0]!.at).toBeNull();
    expect(r.openings[0]!.noOtherMovements).toBe(false);
  });

  it("افتتاحي تاريخه بعد أول فاتورة على الصنف: بيتعلّم كده", () => {
    const r = auditBooks({
      products: [p("p1", "شاي", 50)],
      invoices: [inv("i1", "purchase", 100, "2026-12-01T10:00:00Z", [{ qty: 10, price: 10 }])],
      log: [{ product_id: "p1", qty_before: 0, qty_after: 50, kind: "opening", created_at: "2026-12-05T09:00:00Z" }],
    });
    expect(r.openings[0]!.afterFirstInvoice).toBe(true);
  });

  it("المجموع فوق والترتيب بالأثر: الأكبر أثرًا الأول (والرصيد الصفر مش بيتعرض)", () => {
    const r = auditBooks({ products: [p("p1", "أ", 5), p("p2", "ب", 10), p("p3", "ج", 0)], invoices: [] });
    expect(r.openings.map((o) => o.productId)).toEqual(["p2", "p1"]);
    expect(r.openingTotals).toEqual({ count: 2, qty: 15 });
  });
});
