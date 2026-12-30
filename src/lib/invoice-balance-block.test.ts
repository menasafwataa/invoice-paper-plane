import { describe, expect, it } from "vitest";
import { balanceBlockOf, blockForSave, storedBalanceOf, storedBlockOf } from "./invoice-balance-block";
import { invoiceBalance } from "./accounting";
import type { Invoice } from "./types";

/**
 * **بلوك الحساب المحفوظ على الفاتورة** (٢٨ ديسمبر ٢٠٢٦).
 *
 * المنافس بيخزّن الحساب السابق على الفاتورة وقت الحفظ، والمندوب بيحسبه من جديد كل مرة — فأي قايمة
 * ناقصة على الجهاز بتغيّر رقم مطبوع خرج للعميل (١٨٬٩٣٤٫٧٦ بدل ١٬٠٠٠٫٠٢). الاختبارات دي بتقفل
 * الرقم اللي بيتخزن واللي بيتقرا.
 */

const invoice = (over: Partial<Invoice> = {}): Invoice =>
  ({
    id: "inv-1",
    number: "1001",
    invoice_type: "credit_sale",
    party_id: "p1",
    party_name: "محمود",
    party_phone: null,
    subtotal: 1000,
    discount: 0,
    total: 1000,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-28T10:00:00+00:00",
    ...over,
  }) as unknown as Invoice;

describe("balanceBlockOf: الأرقام اللي بتتخزن على الفاتورة", () => {
  it("فاتورة آجل: السابق + الفاتورة = الإجمالي، والمدفوع صفر", () => {
    const block = balanceBlockOf(
      invoice(),
      { previous: 500, effect: 1000, remaining: 1000, current: 1500 },
      "2026-12-28T10:00:00.000Z",
    );
    expect(block).not.toBeNull();
    expect(block).toMatchObject({
      previous: 500,
      effect: 1000,
      total: 1000,
      grand: 1500,
      paid: 0,
      remaining: 1000,
      current: 1500,
      saved_at: "2026-12-28T10:00:00.000Z",
    });
  });

  it("المدفوع على الفاتورة = إجماليها ناقص أثرها (والسند المربوط داخل)", () => {
    // فاتورة ١٠٠٠ دفع منها ٧٠٠ ⇒ الأثر ٣٠٠، المدفوع ٧٠٠، والباقي ٣٠٠.
    const block = balanceBlockOf(invoice(), { previous: 10_000, effect: 300, remaining: 300, current: 10_300 });
    expect(block).toMatchObject({ previous: 10_000, paid: 700, remaining: 300, grand: 11_000, current: 10_300 });
  });

  it("دفع أكتر من الفاتورة: الزيادة بتتخزن وتتخصم من القديم", () => {
    // عليه ١٠٬٠٠٠ وفاتورة ٥٬٠٠٠ دفع ٧٬٠٠٠ ⇒ الإجمالي ١٥٬٠٠٠، المدفوع ٧٬٠٠٠، الباقي ٠،
    // والرصيد بعدها ٨٬٠٠٠.
    const block = balanceBlockOf(
      invoice({ total: 5000 }),
      { previous: 10_000, effect: -2000, remaining: 0, overpaid: 2000, current: 8000 },
    );
    expect(block).toMatchObject({ previous: 10_000, paid: 7000, remaining: 0, overpaid: 2000, grand: 15_000, current: 8000 });
  });

  it("المرتجع: الإجمالي = السابق − المرتجع، ومفيش مدفوع", () => {
    const block = balanceBlockOf(
      invoice({ invoice_type: "sale_return", total: 95 }),
      { previous: 150, effect: -95, remaining: 0, current: 55 },
    );
    expect(block).toMatchObject({ previous: 150, total: 95, grand: 55, paid: 0, remaining: 0, current: 55 });
  });

  it("حساب مش معروف ⇒ مفيش بلوك (مش صفر)", () => {
    expect(balanceBlockOf(invoice(), null)).toBeNull();
    expect(balanceBlockOf(invoice(), undefined)).toBeNull();
  });
});

describe("القراءة من المخزّن", () => {
  it("فاتورة قديمة بلا بلوك ⇒ null (بتفضل تتحسب زي ما هي)", () => {
    expect(storedBlockOf(invoice())).toBeNull();
    expect(storedBalanceOf(invoice())).toBeNull();
  });

  it("بلوك ناقص أو بايظ ⇒ null بدل رقم نصّه غلط", () => {
    expect(storedBlockOf(invoice({ balance_block: { previous: 1 } as never }))).toBeNull();
    expect(
      storedBlockOf(invoice({ balance_block: { ...blockOf(), current: "بلا" as never } })),
    ).toBeNull();
  });

  it("بلوك سليم ⇒ نفس شكل InvoiceBalance اللي الشاشة والورق بياخدوه", () => {
    const block = blockOf();
    expect(storedBlockOf(invoice({ balance_block: block }))).toMatchObject({ previous: 500, current: 1500 });
    /**
     * **`closing` جزء من الشكل من ١٫٩٫٤٧٦** (٣٠ ديسمبر ٢٠٢٦، قرار مينا: الورق يطبع «رصيد الطرف
     * النهاردة» — آخر سطر في الكشف — مش «الرصيد بعد الفاتورة»). هنا الحساب كله فاتورة واحدة،
     * فالرصيد النهاردة = السابق + الأثر = ١٥٠٠، نفس `current`.
     */
    expect(storedBalanceOf(invoice({ balance_block: block }))).toEqual({
      previous: 500,
      effect: 1000,
      remaining: 1000,
      current: 1500,
      // **`paid` بيسيب البلوك** (٣٠ ديسمبر ٢٠٢٦): الشاشة بتقرا «المدفوع» من البلوك المخزّن
      // (`paidShownFor({ storedPaid })`) عشان رقم واحد على الشاشة والورق — والمتوقّع هنا كان
      // لسه الشكل القديم من غير `paid` ولا `closing`.
      paid: 0,
      closing: 1500,
    });
  });
});

describe("blockForSave: نفس حساب الورق", () => {
  it("بياخد `invoiceBalance` بنفس مدخلات الورق ويحولها لبلوك", () => {
    const inv = invoice();
    const history = [
      invoice({ id: "old-1", number: "1000", total: 500, paid_amount: 0, created_at: "2026-12-20T10:00:00+00:00" }),
    ];
    const live = invoiceBalance(inv, 0, history, [], "customer");
    const block = blockForSave({ invoice: inv, partyType: "customer", openingBalance: 0, invoices: history, payments: [] });
    expect(block).toMatchObject({
      previous: live.previous,
      effect: live.effect,
      remaining: live.remaining,
      current: live.current,
      grand: live.previous + 1000,
    });
    expect(block?.previous).toBe(500);
  });

  it("مصدر ناقص (قوايم مش معروفة) ⇒ مفيش بلوك", () => {
    expect(blockForSave({ invoice: invoice(), partyType: "customer", openingBalance: null, invoices: null, payments: null })).toBeNull();
  });
});

function blockOf() {
  return {
    previous: 500,
    effect: 1000,
    total: 1000,
    grand: 1500,
    paid: 0,
    remaining: 1000,
    current: 1500,
    closing: 1500,
    saved_at: "2026-12-28T10:00:00.000Z",
  };
}
