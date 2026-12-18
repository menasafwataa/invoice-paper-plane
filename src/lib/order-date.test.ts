import { describe, expect, it } from "vitest";
import { orderHtml } from "./share";
import { formatDate } from "./format";

/** ورق الطلبية لازم يكتب تاريخ التسليم زي ما الشاشة بتكتبه (18/12/2026)، مش ISO خام. */
describe("تاريخ التسليم على ورق الطلبية", () => {
  it("بيطبع نفس صيغة الشاشة", () => {
    const html = orderHtml(
      { customerName: "عميل", deliveryDate: "2026-12-18", notes: null },
      [{ id: "l1", product_id: "p1", product_name: "صنف", unit: "قطعة", qty: 1, price: 100, total: 100 }] as never,
      { store_name: "شركة", currency: "EGP" } as never,
    );
    expect(html).toContain(formatDate("2026-12-18"));
    expect(html).not.toContain("2026-12-18T");
  });
});
