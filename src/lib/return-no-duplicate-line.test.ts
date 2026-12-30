import { describe, expect, it } from "vitest";
import { accountLines } from "./share";
import type { Invoice } from "./types";

/**
 * **المرتجع: رقم واحد مش اتنين** (٣٠ ديسمبر ٢٠٢٦).
 *
 * على المرتجع «الباقي» هو رصيد الحساب بعده، فطبع «الباقي ١٢٥» و«رصيد الحساب الحالي ١٢٥» تحت بعض
 * تكرار مينا رفضه («الإجمالي ١٢٥ = الباقي ١٢٥»). السطر بيتشال لما الرقمين يتساووا بس.
 */
const money = (n: number | string | null | undefined) => String(Number(n) || 0);
const side = () => "";
const ret = {
  id: "r1",
  number: "3",
  invoice_type: "sale_return",
  party_id: "c1",
  party_name: "عميل",
  subtotal: 95,
  discount: 0,
  total: 95,
  paid_amount: 0,
  refund_cash: 70,
  notes: null,
  created_at: "2026-12-20T10:00:00Z",
} as unknown as Invoice;

const labels = (bal: never) => accountLines(ret, bal, money, side).map((l) => l.label);

describe("ورقة المرتجع: مفيش سطرين بنفس الرقم", () => {
  it("الباقي = رصيد الحساب الحالي ⇒ سطر «الحالي» بيتشال", () => {
    const out = labels({ previous: 150, effect: -25, remaining: 0, current: 125, closing: 125 } as never);
    expect(out.some((l) => l.includes("الباقي من الفاتورة"))).toBe(true);
    expect(out.some((l) => l.includes("رصيد الحساب الحالي"))).toBe(false);
  });

  it("فيه حركة بعد المرتجع ⇒ الرقمين مختلفين والسطرين بيفضلوا", () => {
    const out = labels({ previous: 150, effect: -25, remaining: 0, current: 125, closing: 80 } as never);
    expect(out.some((l) => l.includes("الباقي من الفاتورة"))).toBe(true);
    expect(out.some((l) => l.includes("رصيد الحساب الحالي"))).toBe(true);
  });
});
