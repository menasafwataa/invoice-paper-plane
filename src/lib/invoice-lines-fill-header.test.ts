import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { runInvoiceLinesFill, type FillPlan, type LinesFillDeps } from "./invoice-lines-fill";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **تصحيح الترويسة مع البنود** (٢٩ ديسمبر ٧٠٧٢، موافقة مينا ٢:١٦ ص على `L-CR-66729`).
 *
 * الفاتورة دي اتسجلت آجل ومدفوعة صفر وهي نقدية ومدفوعة بالكامل (٦٬٨٨٧). القاعدة اللي بنقيسها:
 * ١. التصحيح بيمشي **بعد** ما البنود تثبت — فاتورة بنودها ما اتكتبتش ما تتلمسش ترويستها.
 * ٢. **الإجمالي ما بيتغيّرش** ولا قرش: التصحيح على النوع والمدفوع بس.
 * ٣. الفاتورة اللي مجموع بنودها مش مطابق للإجمالي **ما تتلمسش خالص** (لا بنود ولا ترويسة).
 */

const UID = "u-fill-header";

const invoice = (over: Partial<Invoice> & { id: string }): Invoice =>
  ({ invoice_type: "credit_sale", total: 6887, subtotal: 6887, paid_amount: 0, created_at: "2026-12-27T16:10:33.850Z", ...over }) as unknown as Invoice;

function deps(invoices: Invoice[]): { deps: LinesFillDeps; patched: Array<{ id: string; header: unknown }>; flat: InvoiceItem[] } {
  const flat: InvoiceItem[] = [];
  const patched: Array<{ id: string; header: unknown }> = [];
  const plan: FillPlan = {
    version: 2,
    generatedAt: "2026-12-29T02:20:00+02:00",
    count: 1,
    invoices: [
      {
        id: "inv-66729",
        number: "L-CR-66729",
        total: 6887,
        header: { invoice_type: "cash_sale", paid_amount: 6887 },
        lines: [
          { name: "وراك اطياب ٨٠٠ جم", qty: 60, price: 72, total: 4320, product_id: "p1", unit: "قطعة" },
          { name: "بامية بسمة", qty: 1, price: 550, total: 550, product_id: "p2", unit: "قطعة" },
          { name: "كفتة بداية", qty: 6, price: 35, total: 210, product_id: "p3", unit: "قطعة" },
          { name: "رودي بانيه", qty: 5, price: 70, total: 350, product_id: "p4", unit: "قطعة" },
          { name: "مفروم خشن بداية", qty: 9, price: 85, total: 765, product_id: "p5", unit: "قطعة" },
          { name: "بسمة شورية", qty: 1, price: 480, total: 480, product_id: "p6", unit: "قطعة" },
          { name: "كفتة عائلي", qty: 4, price: 53, total: 212, product_id: "p7", unit: "قطعة" },
        ],
      },
    ],
  };
  return {
    flat,
    patched,
    deps: {
      uid: UID,
      plan,
      loadInvoices: async () => invoices,
      linesOnDevice: async () => [],
      readFlat: async () => flat,
      writeFlat: async (rows) => {
        flat.length = 0;
        flat.push(...rows);
        return true;
      },
      patchHeader: async (inv, header) => {
        patched.push({ id: inv.id, header });
        return true;
      },
      batchSize: 5,
      yieldBetween: async () => undefined,
    },
  };
}

beforeEach(() => {
  localStorage.clear();
});

describe("تصحيح ترويسة الفاتورة مع تعمير البنود", () => {
  it("البنود السبعة مجموعها ٦٬٨٨٧، والترويسة بتتصحح بعد الكتابة", async () => {
    const h = deps([invoice({ id: "inv-66729" })]);
    const report = await runInvoiceLinesFill(h.deps);
    expect(report.written).toBe(1);
    expect(report.rows).toBe(7);
    expect(h.flat).toHaveLength(7);
    expect(Math.round(h.flat.reduce((s, l) => s + Number(l.total), 0) * 100) / 100).toBe(6887);
    expect(h.patched).toEqual([{ id: "inv-66729", header: { invoice_type: "cash_sale", paid_amount: 6887 } }]);
  });

  it("لو مجموع البنود مش مطابق للإجمالي: لا بنود ولا ترويسة", async () => {
    const h = deps([invoice({ id: "inv-66729", total: 7000 })]);
    const report = await runInvoiceLinesFill(h.deps);
    expect(report.written).toBe(0);
    expect(h.flat).toHaveLength(0);
    expect(h.patched).toEqual([]);
    expect(report.skipped[0]?.why).toBe("sum-mismatch");
  });

  it("فاتورة ليها بنود خلاص: ما تتلمسش ولا ترويستها", async () => {
    const h = deps([invoice({ id: "inv-66729" })]);
    h.flat.push({ id: "line-1", invoice_id: "inv-66729", qty: 1, total: 6887 } as unknown as InvoiceItem);
    const report = await runInvoiceLinesFill(h.deps);
    expect(report.written).toBe(0);
    expect(h.patched).toEqual([]);
    expect(report.skipped[0]?.why).toBe("already-has-lines");
  });
});
