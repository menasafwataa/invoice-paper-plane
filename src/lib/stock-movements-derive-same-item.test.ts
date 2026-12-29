import { describe, expect, it } from "vitest";
import { deriveInvoiceMovements } from "./stock-movements-derive";

/**
 * **الصنف اللي في سطرين في نفس الفاتورة = حركة واحدة** (٢٩ ديسمبر ٢٠٢٦).
 *
 * المعرّف `inv:<الفاتورة>:<الصنف>`، فسطرين لنفس الصنف كانوا بيطلعوا **نفس المعرّف** — والكتابة
 * بتقع على صف واحد، فحركة السطر التاني تضيع في الاستعادة. نفس قاعدة `movementsForInvoice`.
 */
describe("حركات مشتقة من الفواتير", () => {
  const inv = { id: "i1", invoice_type: "cash_sale", number: "ق-1", created_at: "2026-12-20T10:00:00.000Z" };

  it("٢ كرتونة (معامل ١٢) + ٣ علب = حركة واحدة بـ٢٧ قطعة، بمعرّف واحد", () => {
    const items = [
      { invoice_id: "i1", product_id: "p1", qty: 2, unit_factor: 12 },
      { invoice_id: "i1", product_id: "p1", qty: 3, unit_factor: 1 },
    ];
    const out = deriveInvoiceMovements([inv], items);
    expect(out).toHaveLength(1);
    expect(out[0]!.id).toBe("inv:i1:p1");
    expect(out[0]!.qty).toBe(-27);
  });

  it("فاتورة شراء: الإشارة موجبة، وصنفين مختلفين = حركتين", () => {
    const buy = { ...inv, id: "i2", invoice_type: "purchase" };
    const items = [
      { invoice_id: "i2", product_id: "p1", qty: 2, unit_factor: 6 },
      { invoice_id: "i2", product_id: "p2", qty: 5 },
    ];
    const out = deriveInvoiceMovements([buy], items);
    expect(out.map((m) => m.id).sort()).toEqual(["inv:i2:p1", "inv:i2:p2"]);
    expect(out.find((m) => m.id === "inv:i2:p1")!.qty).toBe(12);
    expect(out.find((m) => m.id === "inv:i2:p2")!.qty).toBe(5);
  });

  it("المعرّفات فريدة دايمًا مهما تكرر الصنف", () => {
    const items = [
      { invoice_id: "i1", product_id: "p1", qty: 1, unit_factor: 12 },
      { invoice_id: "i1", product_id: "p1", qty: 1, unit_factor: 12 },
      { invoice_id: "i1", product_id: "p1", qty: 1, unit_factor: 1 },
    ];
    const out = deriveInvoiceMovements([inv], items);
    expect(new Set(out.map((m) => m.id)).size).toBe(out.length);
    expect(out[0]!.qty).toBe(-25);
  });
});
