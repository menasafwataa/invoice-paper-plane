import { describe, expect, it } from "vitest";
import { invoiceSendProblem } from "./offline-errors";

/**
 * Mena's report on 13 December: editing a purchase invoice with 4,000 paid against a 308.98 total was
 * refused, and the screen told him «المدفوع أكبر من إجمالي الفاتورة» — as if his number were wrong,
 * when the screen had already accepted it and printed the surplus that would come off the supplier.
 *
 * The refusal comes from the database: the app's own `update_invoice` accepts a payment above the
 * total (migration 20261211010000), so a refusal means the database is still on the older definition.
 * The message has to say that, not blame the amount.
 */
describe("a server refusal of a payment above the total", () => {
  it("says the database is behind, not that the amount is wrong", () => {
    const why = invoiceSendProblem(new Error("invalid paid amount"));
    expect(why).toContain("قاعدة البيانات");
    expect(why).toContain("مسموح");
    expect(why).not.toBe("المدفوع أكبر من إجمالي الفاتورة");
  });

  it("still recognises the other refusals as they were", () => {
    expect(invoiceSendProblem(new Error("invalid discount"))).toBe("الخصم أكبر من إجمالي الفاتورة");
    expect(invoiceSendProblem(new Error("not authenticated"))).toContain("الجلسة انتهت");
  });
});
