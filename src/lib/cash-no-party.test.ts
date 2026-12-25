import { describe, expect, it } from "vitest";
import { cashWithoutPartyRefusal } from "./invoice-edit-save";

/**
 * **بيع سريع بدون عميل، مدفوع أقل من الإجمالي** (٢٥ ديسمبر ٢٠٢٦، مقاس على vc306):
 * صنف ٣٠٠ ومدفوع ١٠٠ → «الباقي ٢٠٠» على صفحة الفاتورة، وصفر في مستحقات العملاء وآجل مستحق،
 * لأن `partyBalance` بتتخطى أي فاتورة بلا `party_id`. «نقدي» مش طرف.
 */
const base = { invoiceType: "cash_sale", hasParty: false, total: 300, paid: 100 };

describe("فاتورة نقدي من غير عميل", () => {
  it("مدفوع أقل من الإجمالي ⇒ مرفوضة برسالة", () => {
    expect(cashWithoutPartyRefusal(base)).toContain("لازم تندفع بالكامل");
  });
  it("مدفوعة بالكامل ⇒ مسموحة", () => {
    expect(cashWithoutPartyRefusal({ ...base, paid: 300 })).toBeNull();
  });
  it("فيه عميل ⇒ مسموحة (الباقي على حسابه)", () => {
    expect(cashWithoutPartyRefusal({ ...base, hasParty: true })).toBeNull();
  });
  it("آجل من غير عميل ⇒ مش شغلها (قاعدة تانية)", () => {
    expect(cashWithoutPartyRefusal({ ...base, invoiceType: "credit_sale" })).toBeNull();
  });
});
