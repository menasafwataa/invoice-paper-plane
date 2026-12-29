import { describe, expect, it } from "vitest";
import { accountLines } from "./share";
import { paidShownFor } from "./paid-shown";
import type { Invoice } from "./types";

/**
 * **الورقة والشاشة ما يطبعوش رقمين مش متوافقين** (٣٠ ديسمبر ٢٠٢٦).
 *
 * «المدفوع» و«الباقي من الفاتورة» كانوا بيتقروا من مصدرين مختلفين: واحد مخزّن على الفاتورة والتاني
 * محسوب دلوقتي. الحارس بيمسك القاعدة (الإجمالي = المدفوع + الباقي) وبيمسك الورق نفسه.
 */
describe("paidShownFor: المدفوع من نفس لحظة الباقي", () => {
  const base = { isReturn: false, total: 1000, overpaid: 0, storedPaid: 0, fallbackPaid: 0 };

  it("باقي ٤٠٠ على إجمالي ١٠٠٠ ⇒ مدفوع ٦٠٠ (حتى لو المخزّن صفر)", () => {
    expect(paidShownFor({ ...base, remaining: 400 })).toBe(600);
  });

  it("L-PU-16711: إجمالي ٥٬٩٤٠ وباقي ٥٬٧٨١٫٥٠ ⇒ مدفوع ١٥٨٫٥٠", () => {
    expect(paidShownFor({ isReturn: false, total: 5940, remaining: 5781.5, storedPaid: 0, fallbackPaid: 0 })).toBe(158.5);
  });

  it("الإجمالي = المدفوع + الباقي دايمًا", () => {
    for (const remaining of [0, 0.01, 137.33, 999.99, 1000]) {
      const paid = paidShownFor({ ...base, remaining });
      expect(paid + remaining).toBeCloseTo(1000, 2);
    }
  });

  it("دفع أكتر من الإجمالي: الزيادة بترجع في المدفوع", () => {
    expect(paidShownFor({ ...base, remaining: 0, overpaid: 100 })).toBe(1100);
  });

  it("مفيش باقي محسوب: بيرجع للمخزّن", () => {
    expect(paidShownFor({ ...base, remaining: null, storedPaid: 250 })).toBe(250);
  });

  it("مفيش باقي ولا مخزّن: بيرجع للمدفوع اللي معانا", () => {
    expect(paidShownFor({ ...base, remaining: undefined, storedPaid: null, fallbackPaid: 90 })).toBe(90);
  });

  it("المرتجع مالهوش مدفوع", () => {
    expect(paidShownFor({ ...base, isReturn: true, remaining: 200 })).toBe(0);
  });
});

describe("الورق: المدفوع والباقي من نفس اللحظة", () => {
  const money = (n: number | string | null | undefined) => String(Number(n) || 0);
  const side = () => "";
  const inv = (over: Partial<Invoice> = {}) =>
    ({
      id: "inv-1",
      number: "L-PU-16711",
      invoice_type: "purchase",
      party_id: "s1",
      party_name: "مورد",
      subtotal: 5940,
      discount: 0,
      total: 5940,
      paid_amount: 0,
      notes: null,
      created_at: "2026-12-20T10:00:00+00:00",
      ...over,
    }) as unknown as Invoice;

  it("بلوك مخزّن مدفوعه صفر + باقي حيّ ٥٬٧٨١٫٥٠ ⇒ الورق يطبع مدفوع ١٥٨٫٥٠", () => {
    const block = {
      previous: 0,
      effect: 5940,
      total: 5940,
      grand: 5940,
      paid: 0,
      remaining: 5940,
      current: 5940,
      saved_at: "2026-12-20T10:00:00.000Z",
    };
    const live = { previous: 0, effect: 5781.5, remaining: 5781.5, current: 5781.5 } as never;
    const lines = accountLines(inv({ balance_block: block } as never), live, money, side);
    const paid = lines.find((l) => l.label.includes("المدفوع"))!;
    const remaining = lines.find((l) => l.label.includes("الباقي من الفاتورة"))!;
    expect(paid.value).toBe("158.5");
    expect(remaining.value).toBe("5781.5");
  });
});
