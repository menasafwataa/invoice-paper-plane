import { describe, expect, it, vi } from "vitest";

/**
 * **٣٠٩ — رقم واحد للصنف على كل الشاشات** (٢٣ ديسمبر ٢٠٢٦).
 *
 * شاشة الأصناف بتقرا: الرصيد المخزّن + حركة **كل** المستندات (المحفوظة واللي في الطابور).
 * شاشة المخزون في وضع الفرع كانت بتقرا: `product_stock` + حركة **الطابور بس** — فصنف رصيده ١٠
 * واتباع منه ٧ كان يبان **٣** في الأصناف و**١٠** في المخزون، وقيمة المخزون ١٠٠ بدل ٣٠.
 *
 * الاختبار بيبني نفس الحالة على الدالة الخالصة اللي الشاشة بقت بتستخدمها.
 */
vi.mock("@/lib/data", () => ({ invoicesQuery: () => ({ queryKey: ["invoices"] }), stockQuery: () => ({ queryKey: ["stock"] }), teamQuery: () => ({ queryKey: ["team"] }) }));
vi.mock("@/lib/local-only", () => ({ isLocalOnly: () => false }));

const { branchFiguresFor } = await import("./branch-view");

const warehouses = [{ id: "w1", branch_id: "b1" }];

describe("رصيد الفرع بيقرا من نفس مصدر رصيد الصنف", () => {
  it("فاتورة محفوظة باعت ٧ من ١٠ ← المخزون يقول ٣ زي الأصناف", () => {
    const figures = branchFiguresFor({
      stock: [{ product_id: "p1", warehouse_id: "w1", qty: 10 }],
      savedInvoices: [
        {
          id: "i1",
          invoice_type: "sale",
          warehouse_id: "w1",
          invoice_items: [{ product_id: "p1", qty: 7 }],
        } as never,
      ],
      writes: [],
      queue: [],
      warehouses,
      branchId: "b1",
    });
    expect(figures.get("p1")?.qty).toBe(3);
  });

  it("وقيمة المخزون على ٣ قطع بتبقى ٣٠ مش ١٠٠", () => {
    const figures = branchFiguresFor({
      stock: [{ product_id: "p1", warehouse_id: "w1", qty: 10 }],
      savedInvoices: [
        {
          id: "i1",
          invoice_type: "sale",
          warehouse_id: "w1",
          invoice_items: [{ product_id: "p1", qty: 7 }],
        } as never,
      ],
      writes: [],
      queue: [],
      warehouses,
      branchId: "b1",
    });
    const qty = figures.get("p1")?.qty ?? 0;
    expect(Math.round(qty * 10 * 100) / 100).toBe(30);
  });
});
