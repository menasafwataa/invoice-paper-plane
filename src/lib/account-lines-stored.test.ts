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
    // مفيش `bal` خالص (القوايم مش على الجهاز): الورق بيطبع المستند، و**ما بيطبعش آخر سطر** — لأن آخر
    // سطر بقى «رصيد الحساب الحالي» (قرار مينا، ٣٠ ديسمبر)، ومش معروف من غير حساب حيّ.
    expect(values(invoice({ balance_block: block }))).toEqual(["500", "1000", "1500", "0", "1000"]);
  });

  it("الحيّ بيكسب على المخزّن لو اختلفوا (قرار مينا ٣٠ ديسمبر: الاتنين حيّين)", () => {
    // البلوك محفوظ بحساب سابق ٥٠٠، والحيّ بيقول ٧٨٠٫٠٢ — الورق يطبع الحيّ.
    const live = { previous: 780.02, effect: 1000, remaining: 1000, current: 1780.02, closing: 1780.02 };
    expect(values(invoice({ balance_block: block }), live)).toEqual(["780.02", "1000", "1780.02", "0", "1000", "1780.02"]);
  });

  it("المدفوع والباقي من نفس اللحظة: مجموعهما = إجمالي الفاتورة، والرصيد = السابق + الأثر", () => {
    // **حكم مينا (٣٠ ديسمبر ٢٠٢٦): الباقي = اللي القايمة والكشف بيقولوه.** أثر المستند ٤٠٠، وسندات
    // الطرف على الحساب غطّت ١٥٠ منه، فالباقي ٢٥٠ والمسدَّد من الحساب ١٥٠ والمدفوع على المستند ٦٠٠.
    const live = { previous: 300, effect: 400, remaining: 250, current: 700, closing: 700 };
    const out = values(invoice({ total: 1000, balance_block: block }), live);
    expect(Number(out[3])).toBe(600); // المدفوع = ١٠٠٠ − ٤٠٠
    expect(Number(out[4])).toBe(150); // مسدَّد من حساب العميل = ٤٠٠ − ٢٥٠
    expect(Number(out[5])).toBe(250); // الباقي = الباقي بتاع الحساب
    expect(Number(out[3]) + Number(out[4]) + Number(out[5])).toBe(1000);
    expect(Number(out[6])).toBe(700); // رصيد الحساب الحالي
  });

  it("فاتورة قديمة بلا بلوك: نفس الحساب الحقيقي زي الأول", () => {
    const live = { previous: 300, effect: 1000, remaining: 1000, current: 1300, closing: 1300 };
    expect(values(invoice(), live)).toEqual(["300", "1000", "1300", "0", "1000", "1300"]);
  });

  it("فاتورة قديمة والرصيد مش معروف: «الرصيد غير متاح» للسابق، ومفيش سطر رصيد حالي", () => {
    const out = values(invoice());
    expect(out[0]).toBe(t("الرصيد غير متاح"));
    expect(out[2]).toBe(t("الرصيد غير متاح"));
    expect(out).toHaveLength(5);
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
    // من غير حساب حيّ مفيش سطر رصيد حالي.
    expect(values(invoice({ total: 5000, balance_block: paid }))).toEqual(["10000", "5000", "15000", "7000", "0"]);
  });
});
