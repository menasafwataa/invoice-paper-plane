import { describe, expect, it } from "vitest";
import { salesBreakdown } from "./accounting";
import type { Invoice } from "./types";

/**
 * **مفيش «بيع» بالسالب** (٢٥ ديسمبر ٢٠٢٦، مراجع vc307): يوم فيه مرتجع بيع ١٥٠ كاش من غير أي بيع،
 * الرئيسية كانت تقول «بيع اليوم = −١٥٠». البيع موجب دايمًا، والمرتجع سطر لوحده.
 */
const inv = (type: string, total: number, at = "2026-12-25T09:00:00Z"): Invoice =>
  ({ id: `${type}-${total}`, invoice_type: type, total, created_at: at }) as unknown as Invoice;

const all = (i: Invoice) => true;

describe("تفصيل البيع", () => {
  it("يوم فيه مرتجع بس: بيع ٠ · مرتجعات ١٥٠ · صافي −١٥٠", () => {
    const b = salesBreakdown([inv("sale_return", 150)], all);
    expect(b).toEqual({ sales: 0, returns: 150, net: -150 });
  });
  it("بيع ٣٠٠ ومرتجع ١٥٠: بيع ٣٠٠ · مرتجعات ١٥٠ · صافي ١٥٠", () => {
    const b = salesBreakdown([inv("cash_sale", 300), inv("sale_return", 150)], all);
    expect(b).toEqual({ sales: 300, returns: 150, net: 150 });
  });
  it("مفيش حاجة: كله صفر — مش سالب", () => {
    expect(salesBreakdown([], all)).toEqual({ sales: 0, returns: 0, net: 0 });
  });
  it("الصافي = البيع − المرتجعات دايمًا", () => {
    const b = salesBreakdown([inv("credit_sale", 500), inv("sale_return", 700)], all);
    expect(b.sales).toBe(500);
    expect(b.returns).toBe(700);
    expect(b.net).toBe(-200);
  });
});
