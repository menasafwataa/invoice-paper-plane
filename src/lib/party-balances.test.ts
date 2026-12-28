import { describe, expect, it } from "vitest";
import { balanceDisagreements, devicePartyBalances } from "./party-balances";
import { statementRows } from "./accounting";

const customer = (id: string, opening = 0) => ({ id, opening_balance: opening });
const supplier = (id: string, opening = 0) => ({ id, opening_balance: opening });

describe("every party balance computed on the device", () => {
  it("reads the documents, not the server's stored row", () => {
    // The case from his own screens: عطا's list row said 2,326 while his statement said 1. The
    // documents say 1, so 1 is the number both screens must show.
    const device = devicePartyBalances({
      customers: [customer("ata", 0)],
      suppliers: [],
      invoices: [{ party_id: "ata", invoice_type: "credit_sale", total: 1000, paid_amount: 999 }],
      payments: [],
    });
    expect(device.get("customer:ata")).toBe(1);
    const disagreements = balanceDisagreements(device, [{ party_type: "customer", party_id: "ata", balance: 2326 }]);
    expect(disagreements).toHaveLength(1);
    expect(disagreements[0]).toMatchObject({ device: 1, server: 2326, difference: -2325 });
  });

  it("adds the opening balance, the five invoice types, and vouchers by direction", () => {
    const device = devicePartyBalances({
      customers: [customer("c1", 500)],
      suppliers: [supplier("s1", 200)],
      invoices: [
        { party_id: "c1", invoice_type: "credit_sale", total: 1000, paid_amount: 400 },
        { party_id: "c1", invoice_type: "sale_return", total: 100, paid_amount: 0 },
        { party_id: "s1", invoice_type: "purchase", total: 700, paid_amount: 200 },
        { party_id: "s1", invoice_type: "purchase_return", total: 50, paid_amount: 0 },
      ],
      payments: [
        { party_type: "customer", party_id: "c1", direction: "in", amount: 300 },
        { party_type: "supplier", party_id: "s1", direction: "out", amount: 100 },
      ],
    });
    // 500 + (1000-400) - 100 - 300 = 700
    expect(device.get("customer:c1")).toBe(700);
    // 200 + (700-200) - 50 - 100 = 550
    expect(device.get("supplier:s1")).toBe(550);
  });

  it("keeps a party with no movement as a zero row, like the database does", () => {
    const device = devicePartyBalances({ customers: [customer("c1", 0)], suppliers: [], invoices: [], payments: [] });
    expect(device.get("customer:c1")).toBe(0);
  });

  it("ignores documents with no party", () => {
    const device = devicePartyBalances({
      customers: [customer("c1")],
      suppliers: [],
      invoices: [{ party_id: null, invoice_type: "credit_sale", total: 900, paid_amount: 0 }],
      payments: [{ party_type: "customer", party_id: null, direction: "in", amount: 100 }],
    });
    expect([...device.keys()]).toEqual(["customer:c1"]);
  });

  it("says nothing when the server agrees", () => {
    const device = new Map([["customer:c1", 300]]);
    expect(balanceDisagreements(device, [{ party_type: "customer", party_id: "c1", balance: 300 }])).toEqual([]);
  });

  it("flags a party the server does not list at all", () => {
    const device = new Map([["customer:c9", 42]]);
    const found = balanceDisagreements(device, []);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ partyId: "c9", device: 42, server: 0 });
  });

  it("puts the biggest gap first", () => {
    const device = new Map([
      ["customer:a", 10],
      ["customer:b", 2000],
    ]);
    const found = balanceDisagreements(device, [
      { party_type: "customer", party_id: "a", balance: 0 },
      { party_type: "customer", party_id: "b", balance: 0 },
    ]);
    expect(found.map((d) => d.partyId)).toEqual(["b", "a"]);
  });

  /**
   * **الرقم المرجعي من كشف مينا نفسه** (٢٨ ديسمبر ٢٠٢٦): شنودة ادور.
   *
   * من الكشف (٣٥٨ سطر): فواتير ٢٩٩٬٢٩٠ · مدفوع مع الفواتير ١٣٥٬٨٠٠ · سندات قبض مستقلة ١٥١٬٠٥٧ ·
   * مرتجعات ٢٠٠ ⇒ الرصيد **١٢٬٢٣٣**. والقايمة كانت بتطلع ١٦٣٬٢٩٠ = ٢٩٩٬٢٩٠ − ١٣٥٬٨٠٠ − ٢٠٠،
   * يعني **سندات القبض المستقلة مش داخلة في حسابها**. التست ده بيقفل الرقم بالقرش على الدالة
   * المشتركة، فأي مسار تاني بيسقط السندات بيفشل هنا.
   */
  it("سندات القبض المستقلة داخلة في الرصيد: شنودة ادور = ١٢٬٢٣٣", () => {
    const device = devicePartyBalances({
      customers: [customer("shnouda", 0)],
      suppliers: [],
      invoices: [
        { party_id: "shnouda", invoice_type: "credit_sale", total: 299_290, paid_amount: 135_800 },
        { party_id: "shnouda", invoice_type: "sale_return", total: 200, paid_amount: 0 } as never,
      ],
      payments: [{ party_id: "shnouda", party_type: "customer", direction: "in", amount: 151_057 }],
    });
    expect(device.get("customer:shnouda")).toBe(12_233);
  });

  /**
   * **الشيك المحصَّل فلوس، واللي تحت التحصيل ورق** (٢٨ ديسمبر ٢٠٢٦).
   *
   * الشيك المحصَّل بيتحوّل سند قبض، فبيتحسب من باب السندات: ١٥١٬٠٥٧ + ٥٬٠٠٠ = ١٥٦٬٠٥٧ ⇒ **٧٬٢٣٣**.
   * والشيك اللي لسه تحت التحصيل سطر ملاحظة بـ`debit: 0 · credit: 0` والرصيد ما بيتلمسش ⇒ **١٢٬٢٣٣**.
   */
  it("شيك محصَّل ٥٬٠٠٠ (بقى سند قبض) ⇒ ٧٬٢٣٣", () => {
    const device = devicePartyBalances({
      customers: [customer("shnouda", 0)],
      suppliers: [],
      invoices: [
        { party_id: "shnouda", invoice_type: "credit_sale", total: 299_290, paid_amount: 135_800 },
        { party_id: "shnouda", invoice_type: "sale_return", total: 200, paid_amount: 0 } as never,
      ],
      payments: [
        { party_id: "shnouda", party_type: "customer", direction: "in", amount: 151_057 },
        { party_id: "shnouda", party_type: "customer", direction: "in", amount: 5_000 },
      ],
    });
    expect(device.get("customer:shnouda")).toBe(7_233);
  });

  it("شيك تحت التحصيل ما بيغيّرش الرصيد — سطر ملاحظة بصفر", () => {
    const rows = statementRows(
      "shnouda",
      0,
      [
        { id: "i1", party_id: "shnouda", invoice_type: "credit_sale", total: 299_290, paid_amount: 135_800, created_at: "2026-12-01T00:00:00Z" },
        { id: "i2", party_id: "shnouda", invoice_type: "sale_return", total: 200, paid_amount: 0, refund_cash: 0, created_at: "2026-12-02T00:00:00Z" },
      ] as never,
      [{ id: "p1", party_id: "shnouda", party_type: "customer", direction: "in", amount: 151_057, created_at: "2026-12-03T00:00:00Z" }] as never,
      "customer",
      [{ id: "c1", customer_id: "shnouda", status: "pending", amount: 5_000, cheque_number: "123", due_date: "2026-12-20" }] as never,
    );
    const note = rows.find((r) => (r as { info?: boolean }).info);
    expect(note).toBeTruthy();
    expect(note?.debit).toBe(0);
    expect(note?.credit).toBe(0);
    // آخر حركة حقيقية = الرصيد النهائي، والشيك ما حرّكش حاجة.
    const lastReal = [...rows].reverse().find((r) => !(r as { info?: boolean }).info);
    expect(lastReal?.balance).toBe(12_233);
  });
});
