import { describe, expect, it } from "vitest";
import { accountLines, balanceSide, whatsappDigits } from "./share";
import type { Invoice } from "./types";

/**
 * **قرارين مينا (٢٩ ديسمبر ٢٠٢٦):**
 * ١. رقم موبايل ١٠ خانات بيبدأ بـ١ والدولة ٢٠ ⇒ يتضاف له كود الدولة. رسالة تروح لحد غريب أسوأ من
 *    رقم ما يفتحش.
 * ٢. «الباقي من الفاتورة» على الورق بمعادلة مينا بالحرف (الإجمالي − المدفوع) — السالب زيادة دفع،
 *    وما بيتقصّش على صفر؛ بس السطر اللي جنبه يقول «زيادة مدفوعة» بالكلمة.
 */

describe("رقم واتساب", () => {
  it("محلي بصفر: بياخد كود الدولة", () => {
    expect(whatsappDigits("01001234567", "20")).toBe("201001234567");
  });

  it("دولي بصيغة +: زي ما هو", () => {
    expect(whatsappDigits("+20 100 123 4567", "20")).toBe("201001234567");
  });

  it("بصيغة 00: الصفرين بيتشالوا", () => {
    expect(whatsappDigits("00201001234567", "20")).toBe("201001234567");
  });

  it("١٠ خانات بلا صفر بيبدأ بـ١: كود الدولة بيتضاف (قرار مينا)", () => {
    expect(whatsappDigits("1001234567", "20")).toBe("201001234567");
  });

  it("نفس الرقم على دولة تانية ما بيتلمسش", () => {
    expect(whatsappDigits("1001234567", "966")).toBe("1001234567");
  });

  it("الرقم الكامل ما بيتضاعفش", () => {
    expect(whatsappDigits("201001234567", "20")).toBe("201001234567");
  });

  it("فاضي يفضل فاضي (واتساب بيسأل يختار المحادثة)", () => {
    expect(whatsappDigits("", "20")).toBe("");
    expect(whatsappDigits(null, "20")).toBe("");
  });
});

const invoice = {
  id: "inv-over",
  invoice_type: "credit_sale",
  party_id: "c1",
  party_name: "عميل",
  total: 1000,
  subtotal: 1000,
  discount: 0,
  paid_amount: 1600,
  created_at: "2026-12-29T09:00:00Z",
  invoice_items: [],
} as unknown as Invoice;

const money = (n: number | string | null | undefined) => String(Number(n) || 0);
const lines = (inv: Invoice, bal: Parameters<typeof accountLines>[1]) => accountLines(inv, bal, money, balanceSide);

describe("ورقة الفاتورة: الزيادة المدفوعة", () => {
  it("الباقي بيطلع سالب بمعادلة مينا، والسطر جنبه بيقول زيادة مدفوعة", () => {
    const out = lines(invoice, { previous: 500, effect: -600, remaining: 0, current: -100 });
    const remaining = out.find((l) => l.label.includes("الباقي من الفاتورة"));
    const current = out[out.length - 1]!;
    expect(remaining?.value).toBe("-100");
    expect(current.label).toContain("زيادة مدفوعة");
    expect(current.label).toContain("100");
  });

  it("فاتورة مدفوعة بالظبط: مفيش كلمة زيادة", () => {
    const out = lines(invoice, { previous: 500, effect: 0, remaining: 0, current: 500 });
    const current = out[out.length - 1]!;
    expect(current.label).not.toContain("زيادة مدفوعة");
  });

  it("المرتجع ما بياخدش سطر زيادة", () => {
    const ret = { ...invoice, invoice_type: "sale_return", total: 100, refund_cash: 0 } as unknown as Invoice;
    const out = lines(ret, { previous: 500, effect: 100, remaining: 0, current: 400 });
    expect(out[out.length - 1]!.label).not.toContain("زيادة مدفوعة");
  });
});
