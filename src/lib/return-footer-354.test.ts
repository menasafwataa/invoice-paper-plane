import { describe, expect, it } from "vitest";
import { paperFooter } from "./share";

/**
 * **عيب ٣٥٤** (٢٤ ديسمبر ٢٠٢٦): فوتر مرتجع الشراء كان بيقول «المستند ده مش فاتورة بيع» — والمستند
 * بيروح للمورد. النص بقى بيقول نوعه، ومرتجع البيع زي ما هو.
 */
const inv = (type: string) =>
  ({ id: "x", number: "1", invoice_type: type, party_id: "p1", party_name: "طرف", created_at: "2026-12-24T10:00:00Z", total: 20, paid_amount: 0, invoice_items: [] }) as never;

describe("فوتر المرتجع بيقول نوعه", () => {
  it("مرتجع شراء: «للمورد … مش فاتورة شراء»", () => {
    const text = paperFooter(inv("purchase_return"), null, "");
    expect(text).toContain("إثبات رد بضاعة للمورد");
    expect(text).not.toContain("مش فاتورة بيع");
  });
  it("مرتجع بيع: «… مش فاتورة بيع» زي الأول", () => {
    const text = paperFooter(inv("sale_return"), null, "");
    expect(text).toContain("إثبات رد بضاعة");
    expect(text).toContain("مش فاتورة بيع");
  });
  it("فاتورة عادية: التذييل بتاع الإعدادات زي ما هو", () => {
    expect(paperFooter(inv("credit_sale"), { invoice_footer: "شكرًا" }, "افتراضي")).toBe("شكرًا");
    expect(paperFooter(inv("credit_sale"), null, "افتراضي")).toBe("افتراضي");
  });
});
