import { describe, expect, it } from "vitest";
import { buildReport, salesBreakdown } from "./accounting";
import type { Invoice } from "./types";

/**
 * **الرئيسية والتقرير رقم واحد على نفس البيانات** (٢٧ ديسمبر ٢٠٢٦).
 *
 * عيب #١٧: «بيع الشهر» في الرئيسية ٣٬٠٥٠ والتقرير «بيع ٣٬١٥٠ · صافي ٣٬٠٥٠» — ١٠٠ ناقصة،
 * والحساب كان بيخصم المرتجع مرتين.
 *
 * القاعدة اللي التست ده بيقفلها: «بيع» في الاتنين = إجمالي فواتير البيع **من غير خصم المرتجع**،
 * والمرتجع سطر لوحده، والصافي = بيع − مرتجع، مرة واحدة. الأساس واحد في الدالتين
 * (`salesBreakdown` للرئيسية و`buildReport` للتقرير)، والتست بيثبت إنهم مش ممكن يفترقوا.
 */
const row = (over: Record<string, unknown>) =>
  ({
    id: "x", company_id: "co", party_id: "c-1", party_name: "عميل", discount: 0,
    created_at: "2026-12-10T10:00:00Z", invoice_items: [], ...over,
  }) as unknown as Invoice;

const rows = [
  row({ id: "s1", invoice_type: "credit_sale", total: 2000, subtotal: 2000 }),
  row({ id: "s2", invoice_type: "cash_sale", total: 1150, subtotal: 1150 }),
  row({ id: "r1", invoice_type: "sale_return", total: 100, subtotal: 100 }),
];

describe("الرئيسية والتقرير: نفس الأساس ونفس الأرقام", () => {
  it("بيع = إجمالي البيع من غير المرتجع، والمرتجع مرة واحدة في الصافي", () => {
    const home = salesBreakdown(rows, () => true);
    expect(home.sales).toBe(3150);
    expect(home.returns).toBe(100);
    expect(home.net).toBe(3050);
  });

  it("أرقام التقرير = أرقام الرئيسية على نفس الفواتير", () => {
    const home = salesBreakdown(rows, () => true);
    const r = buildReport(rows, [], [], "all");
    expect(r.sales).toBe(home.sales);
    expect(r.returns).toBe(home.returns);
    expect(home.net).toBe(r.sales - r.returns);
  });

  it("يوم فيه مرتجع وبس: بيع ٠ مش بالسالب، والمرتجع في خانه لوحده", () => {
    const b = salesBreakdown([row({ id: "r2", invoice_type: "sale_return", total: 150, subtotal: 150 })], () => true);
    expect(b.sales).toBe(0);
    expect(b.returns).toBe(150);
    expect(b.net).toBe(-150);
  });
});
