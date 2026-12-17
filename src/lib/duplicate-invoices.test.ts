import { describe, expect, it } from "vitest";
import { duplicateConfidence, duplicateDetail, findDuplicatePairs, lineSignature } from "./duplicate-invoices";
import type { Invoice, InvoiceItem } from "./types";

/**
 * فحص التكرار — فلوس ناس: لو فاتورتين اتحسبوا، رصيد العميل بيتضاعف.
 * القاعدة: نفس الطرف + نفس الإجمالي + وقت قريب = مشتبهة؛ اختلاف في الأصناف أو المبلغ = مش مكررة.
 */
const item = (name: string, qty: number, price: number): InvoiceItem =>
  ({ product_name: name, qty, price, product_id: null }) as unknown as InvoiceItem;

const inv = (over: Partial<Invoice> & { id: string; created_at: string }): Invoice =>
  ({
    invoice_type: "cash_sale",
    party_id: "p1",
    party_name: "احمد فاروق",
    total: 1971,
    paid_amount: 1971,
    subtotal: 1971,
    discount: 0,
    number: null,
    invoice_items: [item("بامية", 1, 1971)],
    ...over,
  }) as unknown as Invoice;

describe("فحص الفواتير المكررة", () => {
  it("نفس العميل ونفس المبلغ ونفس الأصناف في نفس اليوم = مشتبهة", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z" }),
      inv({ id: "b", created_at: "2026-12-16T10:20:00Z" }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.keep.id).toBe("a");
    expect(pairs[0]!.suspect.id).toBe("b");
    expect(pairs[0]!.gapMinutes).toBe(20);
    expect(pairs[0]!.sameItems).toBe(true);
  });

  it("أصناف مختلفة = «مش متأكد»، مش «مكرر» — بس بتفضل معروضة", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z" }),
      inv({
        id: "b",
        created_at: "2026-12-16T10:20:00Z",
        invoice_items: [item("طماطم", 2, 500), item("بامية", 1, 971)],
      }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.sameItems).toBe(false);
    expect(duplicateConfidence(pairs[0]!)).toBe("unsure");
  });

  it("نقدي وآجل بنفس المبلغ ونفس العميل = مكرر (النوع مش شرط)", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z" }),
      inv({ id: "b", created_at: "2026-12-16T10:40:00Z", invoice_type: "credit_sale" as never, paid_amount: 0 }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.sameKind).toBe(false);
    expect(duplicateConfidence(pairs[0]!)).toBe("likely");
    expect(duplicateDetail(pairs[0]!)).toContain("واحدة نقدي والتانية آجل");
  });

  it("مبلغ مختلف = مش تكرار", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z" }),
      inv({ id: "b", created_at: "2026-12-16T10:20:00Z", total: 1900 }),
    ]);
    expect(pairs).toEqual([]);
  });

  it("وقت بعيد (أكتر من ٣ ساعات) = مش تكرار", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T08:00:00Z" }),
      inv({ id: "b", created_at: "2026-12-16T14:00:00Z" }),
    ]);
    expect(pairs).toEqual([]);
  });

  it("عميل مختلف = مش تكرار", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z" }),
      inv({ id: "b", created_at: "2026-12-16T10:10:00Z", party_id: "p2", party_name: "عطا" }),
    ]);
    expect(pairs).toEqual([]);
  });

  it("مفيش بنود على الجهاز: بيتعرض للمراجعة مش بيتشال", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z", invoice_items: [] }),
      inv({ id: "b", created_at: "2026-12-16T10:05:00Z", invoice_items: [] }),
    ]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.sameItems).toBeNull();
    expect(duplicateDetail(pairs[0]!)).toContain("مفيش بنود على الجهاز");
    expect(duplicateConfidence(pairs[0]!)).toBe("unsure");
  });

  it("تلات فواتير متطابقة بتطلع زوجين، والجملة بتقول الفرق", () => {
    const pairs = findDuplicatePairs([
      inv({ id: "a", created_at: "2026-12-16T10:00:00Z" }),
      inv({ id: "b", created_at: "2026-12-16T10:30:00Z" }),
      inv({ id: "c", created_at: "2026-12-16T11:00:00Z" }),
    ]);
    expect(pairs).toHaveLength(3);
    expect(duplicateDetail(pairs[0]!)).toContain("فرق 30 دقيقة");
  });

  it("البصمة ما بتفرقش بالترتيب", () => {
    const x = [item("بامية", 1, 500), item("طماطم", 2, 100)];
    expect(lineSignature(x)).toBe(lineSignature([...x].reverse()));
  });
});
