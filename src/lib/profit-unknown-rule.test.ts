import { describe, expect, it } from "vitest";
import { profitIsUnknown } from "./profit-rank";
import { buildReport } from "./accounting";
import type { Invoice } from "./types";

/**
 * **أي مدخل «مش معروف» ⇒ الناتج «مش معروف»** (٢٧ ديسمبر ٢٠٢٦، قرار الوالد).
 *
 * الحالة المقيسة على اللايف (ديسمبر): «الربح الإجمالي — مش معروف · ٧ بنود من غير تكلفة» و«صافي
 * الربح −٧٥» في نفس الشاشة. الـ−٧٥ = ٠ − ٧٥ مصروفات: رقم قاطع مبني على مجهول.
 */
const inv = (o: Record<string, unknown>) =>
  ({ id: "x", company_id: "co", party_id: "c1", party_name: "عميل", discount: 0, paid_amount: 0,
     created_at: "2026-12-10T10:00:00Z", invoice_items: [], ...o }) as unknown as Invoice;

describe("الربح المجهول", () => {
  it("بنود من غير تكلفة ⇒ مجهول مهما كان الرقم (حتى لو سالب)", () => {
    expect(profitIsUnknown(0, 7)).toBe(true);
    expect(profitIsUnknown(-75, 7)).toBe(true); // الحالة اللي على الشاشة
    expect(profitIsUnknown(1500, 7)).toBe(true);
  });

  it("مفيش بنود ناقصة ⇒ الرقم معروف (موجب أو سالب)", () => {
    expect(profitIsUnknown(500, 0)).toBe(false);
    expect(profitIsUnknown(-40, 0)).toBe(false);
  });

  it("التقرير بيقول عدد البنود الناقصة وقيمتها", () => {
    const line = (id: string, qty: number, price: number, cost?: number) => ({
      id, invoice_id: "s1", qty, price, total: qty * price, ...(cost === undefined ? {} : { unit_cost: cost }),
    });
    const sale = inv({
      id: "s1", number: "1", invoice_type: "credit_sale", total: 1000, subtotal: 1000,
      invoice_items: [line("l1", 1, 600, 400), line("l2", 1, 400)],
    });
    const r = buildReport([sale], [], [], "all");
    expect(r.uncostedLines).toBe(1);
    expect(r.uncostedSales).toBe(400);
    expect(profitIsUnknown(r.netProfit, r.uncostedLines)).toBe(true);
  });
});
