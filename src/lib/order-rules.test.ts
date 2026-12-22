import { describe, expect, it } from "vitest";
import { orderCanBeDeleted } from "./order-rules";

/** عيب #١٦ من مراجعة المدفوعات (٢٢ ديسمبر ٢٠٢٦): طلبية بقت فاتورة كانت بتتمسح من شاشة الطلبيات. */
describe("حذف الطلبية", () => {
  it("طلبية بقت فاتورة ما بتتمسحش", () => {
    expect(orderCanBeDeleted({ invoice_id: "inv-1" })).toBe(false);
  });
  it("طلبية لسه ما بقتش فاتورة بتتمسح", () => {
    expect(orderCanBeDeleted({ invoice_id: null })).toBe(true);
    expect(orderCanBeDeleted({})).toBe(true);
  });
});
