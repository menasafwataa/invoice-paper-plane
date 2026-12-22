import { describe, expect, it } from "vitest";
import { balancesFromMovements, movementsForInvoice, movementsForReturn, openingMovements, reconcileBalances, reversalOf } from "./stock-ledger";

/**
 * **سجل الحركات** (٢٢ ديسمبر ٢٠٢٦): الرصيد = مجموع الحركات، وكل مستند بيتسجل مرة واحدة،
 * والتعديل بيعكس القديم ويكتب جديد، والمسح بيعكس بس.
 */
const line = (id: string, qty: number, factor = 1) => ({ product_id: id, qty, unit: "كرتونة", unit_factor: factor });

describe("حركات المخزون", () => {
  it("شراء بيزوّد، والبيع بينقص، والوحدة بتتضرب في معاملها", () => {
    const buy = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [line("p1", 2, 12), line("p1", 3)], at: "2026-12-22", sign: 1 });
    expect(buy.length).toBe(1); // نفس الصنف = حركة واحدة
    expect(buy[0]!.baseDelta).toBe(27);
    const sell = movementsForInvoice({ docId: "inv2", invoiceType: "cash_sale", items: [line("p1", 2, 12)], at: "2026-12-22", sign: -1 });
    expect(sell[0]!.baseDelta).toBe(-24);
  });

  it("نفس المستند ما بيسجلش حركتين: المعرّف مشتق من المستند والصنف والاتجاه", () => {
    const a = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [line("p1", 1)], at: "x", sign: 1 });
    const b = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [line("p1", 1)], at: "y", sign: 1 });
    expect(a[0]!.id).toBe(b[0]!.id);
  });

  it("تعديل = عكس + حركة جديدة، والرصيد بيرجع صح", () => {
    const first = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [line("p1", 5)], at: "t1", sign: 1 });
    expect(balancesFromMovements(first).get("p1")).toBe(5);
    const undo = first.map((r) => reversalOf(r, "t2", 1));
    const again = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [line("p1", 8)], at: "t2", sign: 1, seq: 2 });
    expect(balancesFromMovements([...first, ...undo, ...again]).get("p1")).toBe(8);
  });

  it("مسح = عكس، والرصيد يرجع زي ما كان", () => {
    const first = movementsForInvoice({ docId: "inv9", invoiceType: "cash_sale", items: [line("p1", 3)], at: "t1", sign: -1 });
    const undo = first.map((r) => reversalOf(r, "t2"));
    expect(balancesFromMovements([...first, ...undo]).get("p1")).toBe(0);
    expect(undo[0]!.reverses).toBe(first[0]!.id);
  });

  it("الفرق بين المخزّن والمحسوب بيتقال، مش بيتصلّح لوحده", () => {
    const rows = reconcileBalances(new Map([["p1", 0], ["p2", 5]]), new Map([["p1", 27], ["p2", 5]]));
    expect(rows.length).toBe(1);
    expect(rows[0]).toEqual({ productId: "p1", stored: 0, computed: 27, delta: 27 });
  });
});

describe("المعامل والمرتجع والافتتاحي", () => {
  it("الحركة بتحمل معاملها: تغيير كارت الصنف بعدين ما بيغيّرش التاريخ", () => {
    const old = movementsForInvoice({ docId: "a", invoiceType: "purchase", items: [{ product_id: "p1", qty: 1, unit: "كرتونة", unit_factor: 12 }], at: "t1", sign: 1 });
    expect(old[0]!.factor).toBe(12);
    // كارت الصنف بقى ١٥ — الحركة القديمة زي ما هي.
    expect(old[0]!.baseDelta).toBe(12);
  });

  it("مرتجع كامل بيرجّع الرصيد صفر بمعامل الأصل", () => {
    const buy = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [{ product_id: "p1", qty: 2, unit: "كرتونة", unit_factor: 12 }], at: "t1", sign: 1 });
    const back = movementsForReturn({ original: buy, docId: "ret1", at: "t2" });
    expect(balancesFromMovements([...buy, ...back]).get("p1")).toBe(0);
    expect(back[0]!.factor).toBe(12);
  });

  it("مرتجع جزئي بيعكس الجزء بس", () => {
    const buy = movementsForInvoice({ docId: "inv1", invoiceType: "purchase", items: [{ product_id: "p1", qty: 10, unit: "علبة", unit_factor: 1 }], at: "t1", sign: 1 });
    const back = movementsForReturn({ original: buy, docId: "ret2", at: "t2", baseQtyByProduct: new Map([["p1", 4]]) });
    expect(balancesFromMovements([...buy, ...back]).get("p1")).toBe(6);
  });

  it("الرصيد الافتتاحي حركة واحدة لكل صنف، وببصمة تمنع التكرار", () => {
    const rows = openingMovements([{ id: "p1", qty: 10 }, { id: "p2", qty: 0 }], "2026-12-22");
    expect(rows.length).toBe(1);
    expect(rows[0]!.baseDelta).toBe(10);
    expect(rows[0]!.id).toContain("migration-1");
    // تشغيل تاني: نفس المعرّف، فمفيش حركة تانية.
    const again = openingMovements([{ id: "p1", qty: 10 }], "2026-12-23");
    expect(again[0]!.id).toBe(rows[0]!.id);
  });
});
