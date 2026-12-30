import { describe, expect, it } from "vitest";
import { accountLines } from "./share";
import type { Invoice } from "./types";

/**
 * **اسم سطر «مسدَّد من حساب …» بيتبع ناحية الفاتورة** (٣٠ ديسمبر ٢٠٢٦).
 *
 * على فاتورة شراء، اللي سدّد على الحساب هو **المورد**، والورق كان بيطبع «مسدَّد من حساب العميل» —
 * طرف مش موجود على الورقة أصلًا.
 */
const money = (n: number | string | null | undefined) => String(Number(n) || 0);
const side = () => "";

const inv = (over: Partial<Invoice>) =>
  ({
    id: "i1",
    number: "1",
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "طرف",
    subtotal: 500,
    discount: 0,
    total: 500,
    paid_amount: 300,
    notes: null,
    created_at: "2026-12-01T10:00:00Z",
    ...over,
  }) as unknown as Invoice;

const labels = (i: Invoice) =>
  accountLines(i, { previous: 0, effect: 200, remaining: 100, current: 0, closing: 0 } as never, money, side).map((l) => l.label);

describe("سطر المسدَّد من الحساب", () => {
  it("فاتورة بيع: «مسدَّد من حساب العميل»", () => {
    const out = labels(inv({}));
    expect(out.some((l) => l.includes("مسدَّد من حساب العميل"))).toBe(true);
    expect(out.some((l) => l.includes("مسدَّد من حساب المورد"))).toBe(false);
  });

  it("فاتورة شراء: «مسدَّد من حساب المورد»", () => {
    const out = labels(inv({ invoice_type: "purchase", party_id: "s1" }));
    expect(out.some((l) => l.includes("مسدَّد من حساب المورد"))).toBe(true);
    expect(out.some((l) => l.includes("مسدَّد من حساب العميل"))).toBe(false);
  });
});
