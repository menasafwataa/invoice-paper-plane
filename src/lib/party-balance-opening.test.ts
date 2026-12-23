import { describe, expect, it } from "vitest";
import { devicePartyBalances } from "./party-balances";

/**
 * **٣١٤** (٢٣ ديسمبر ٢٠٢٦، مينا): عميل برصيد افتتاحي ١٠٠ — كشف الحساب يقول ١٠٠ والرئيسية وشاشة
 * العملاء يقولوا ٠. الرقم لازم يتحسب **بدالة واحدة**: افتتاحي + فواتير آجلة − سندات قبض + مرتجعات.
 */
describe("رصيد الطرف من دالة واحدة", () => {
  it("افتتاحي ١٠٠ + فاتورة آجلة ٥٠ − سند قبض ٣٠ = ١٢٠", () => {
    const map = devicePartyBalances({
      customers: [{ id: "c1", opening_balance: 100 } as never],
      suppliers: [],
      invoices: [{ id: "i1", party_id: "c1", invoice_type: "credit_sale", total: 50, paid_amount: 0 } as never],
      payments: [{ id: "p1", party_id: "c1", party_type: "customer", amount: 30, direction: "in" } as never],
    });
    expect(map.get("customer:c1")).toBe(120);
  });

  it("ونفس القاعدة للمورد: افتتاحي ١٠٠ + توريد ٥٠ − سند صرف ٣٠ = ١٢٠", () => {
    const map = devicePartyBalances({
      customers: [],
      suppliers: [{ id: "s1", opening_balance: 100 } as never],
      invoices: [{ id: "i2", party_id: "s1", invoice_type: "purchase", total: 50, paid_amount: 0 } as never],
      payments: [{ id: "p2", party_id: "s1", party_type: "supplier", amount: 30, direction: "out" } as never],
    });
    expect(map.get("supplier:s1")).toBe(120);
  });
});
