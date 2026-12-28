import { describe, expect, it } from "vitest";
import { accountLines } from "./share";
import { t } from "./i18n";
import type { Invoice } from "./types";

/**
 * **كل مخرج للفاتورة بيقرا الأرقام المحفوظة عليها** (٢٨ ديسمبر ٢٠٢٦).
 *
 * بلوك الحساب بيتحسب مرة واحدة وقت الحفظ ويتخزن على الفاتورة، والورق (A4 · حراري · PDF · واتساب)
 * كله بيعدي من `accountLines` — فالسطور الخمسة لازم تطلع من المخزّن، حتى لو القوايم اللي كان
 * الرقم بيتحسب منها مش على الجهاز. والفاتورة القديمة اللي مالهاش بلوك تفضل على الحساب الحقيقي.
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

const money = (n: number | string | null | undefined) => String(Number(n) || 0);
const side = () => "";
const values = (inv: Invoice, bal?: Parameters<typeof accountLines>[1]) =>
  accountLines(inv, bal, money, side).map((l) => l.value);

const block = {
  previous: 500,
  effect: 1000,
  total: 1000,
  grand: 1500,
  paid: 0,
  remaining: 1000,
  current: 1500,
  saved_at: "2026-12-28T10:00:00.000Z",
};

describe("accountLines: الأرقام المحفوظة على الفاتورة", () => {
  it("البلوك المخزّن بيطبع السطور الخمسة بدون أي حساب حقيقي", () => {
    // مفيش `bal` خالص (القوايم مش على الجهاز): الورق كان بيقول «الرصيد غير متاح».
    expect(values(invoice({ balance_block: block }))).toEqual(["500", "1000", "1500", "0", "1000", "1500"]);
  });

  it("المخزّن بيكسب على الحساب الحقيقي لو اختلفوا (الورق اللي خرج ما بيتغيّرش)", () => {
    const live = { previous: 780.02, effect: 1000, remaining: 1000, current: 1780.02 };
    expect(values(invoice({ balance_block: block }), live)).toEqual(["500", "1000", "1500", "0", "1000", "1500"]);
  });

  it("فاتورة قديمة بلا بلوك: نفس الحساب الحقيقي زي الأول", () => {
    const live = { previous: 300, effect: 1000, remaining: 1000, current: 1300 };
    expect(values(invoice(), live)).toEqual(["300", "1000", "1300", "0", "1000", "1300"]);
  });

  it("فاتورة قديمة والرصيد مش معروف: «الرصيد غير متاح» زي ما كانت", () => {
    const out = values(invoice());
    expect(out[0]).toBe(t("الرصيد غير متاح"));
    expect(out[2]).toBe(t("الرصيد غير متاح"));
    expect(out[5]).toBe(t("الرصيد غير متاح"));
  });

  it("المدفوع والزيادة من المخزّن (دفع أكتر من الفاتورة)", () => {
    const paid = {
      previous: 10_000,
      effect: -2000,
      total: 5000,
      grand: 15_000,
      paid: 7000,
      remaining: 0,
      current: 8000,
      overpaid: 2000,
      saved_at: "2026-12-28T10:00:00.000Z",
    };
    expect(values(invoice({ total: 5000, balance_block: paid }))).toEqual(["10000", "5000", "15000", "7000", "0", "8000"]);
  });
});
