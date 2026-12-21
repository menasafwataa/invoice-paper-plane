import { describe, expect, it } from "vitest";
import { profitRanking, unknownProfitLines } from "./profit-rank";
import type { Invoice, InvoiceItem } from "./types";
import { saveLicense } from "./license";

// الدالتين دول من التقارير المتقدمة (مدفوعة) والقفل جوه الدالة نفسها، فالاختبار بيدخل بترخيص ساري.
beforeEach(() => {
  saveLicense({ code: "V2.201227525066.2099-12-31.TEST", expires: "2099-12-31", phone: "201227525066", device: "test" });
});

/**
 * The two cards on the reports screen, when the period has sales but no costs.
 *
 * «الفاتورة الأكثر ربحاً — ٠» and «المنتج الأكثر ربحاً: لا مبيعات» were both reading a figure nobody
 * worked out as if it were a real one. A period whose lines carry no purchase price has no profit
 * to rank, and the card has to say that and open the list of the items whose cost is missing.
 */

const line = (o: Partial<InvoiceItem>): InvoiceItem =>
  ({
    product_id: "p1",
    product_name: "صنف",
    unit: "قطعة",
    qty: 1,
    price: 100,
    total: 100,
    discount: 0,
    unit_cost: 60,
    unit_factor: 1,
    ...o,
  }) as InvoiceItem;

const inv = (o: Partial<Invoice>): Invoice =>
  ({
    id: o.id ?? Math.random().toString(36),
    number: null,
    invoice_type: "credit_sale",
    party_id: "c1",
    party_name: "عميل",
    party_phone: null,
    subtotal: 0,
    discount: 0,
    total: 0,
    paid_amount: 0,
    notes: null,
    stock_applied: true,
    created_at: "2026-12-10T10:00:00Z",
    ...o,
  }) as Invoice;

const win = { from: "2026-12-01", to: "2026-12-31" };

describe("a profit card with no cost to work from", () => {
  it("says the profit is unknown and names how many lines have no cost", () => {
    const invoices = [inv({ id: "i1", total: 1000, invoice_items: [line({ unit_cost: 0, total: 600 }), line({ unit_cost: 0, total: 400 })] })];
    const rank = profitRanking(invoices, [], "custom", win)!;

    // البند ظاهر ومتوسّم «بلا تكلفة» بدل ما يختفي، وربحه صفر مش داخل في رقم الربح.
    expect(rank.items).toHaveLength(1);
    expect(rank.items[0]!.uncosted).toBe(true);
    expect(rank.items[0]!.profit).toBe(0);
    expect(rank.skippedLines).toBe(2);
    expect(unknownProfitLines(rank, "item")).toBe(2);
    // The invoice list still holds the invoice, with a profit of exactly zero: that zero is the
    // one the card used to print as «الفاتورة الأكثر ربحاً — ٠».
    expect(rank.invoices[0]!.profit).toBe(0);
    expect(unknownProfitLines(rank, "invoice")).toBe(2);
  });

  it("keeps the real winner when some lines do have a cost", () => {
    const invoices = [
      inv({ id: "i1", total: 1000, invoice_items: [line({ product_name: "أ", unit_cost: 60 })] }),
      inv({ id: "i2", total: 500, invoice_items: [line({ product_name: "ب", unit_cost: 0 })] }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    expect(rank.items[0]!.name).toBe("أ");
    expect(unknownProfitLines(rank, "item")).toBe(0);
    expect(unknownProfitLines(rank, "invoice")).toBe(0);
  });

  it("stays «لا مبيعات» when nothing was sold at all", () => {
    const rank = profitRanking([], [], "custom", win)!;
    expect(rank.skippedLines).toBe(0);
    expect(unknownProfitLines(rank, "item")).toBe(0);
    expect(unknownProfitLines(rank, "invoice")).toBe(0);
  });
});

describe("خصم على فاتورة مفيهاش أي تكلفة", () => {
  it("مايعملش خسارة وهمية: الربح مش معروف مش «−الخصم»", () => {
    // الفاتورة دي عندها خصم ١٠٠ ومفيش أي بند بتكلفة مسجلة. قبل الإصلاح كان الكارت بيقول
    // «الفاتورة الأكثر ربحاً −١٠٠ ج.م»: خسارة محدش حسبها، بإشارة سالب في كارت.
    const invoices = [
      inv({
        id: "i1",
        total: 300,
        discount: 100,
        invoice_items: [line({ unit_cost: 0, total: 300 }), line({ unit_cost: 0, total: 100 })],
      }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    expect(rank.invoices[0]!.profit).toBe(0);
    expect(unknownProfitLines(rank, "invoice")).toBeGreaterThan(0);
  });

  it("الفاتورة اللي بنودها بتكلفة لسه بتطلع خسارتها الحقيقية", () => {
    const invoices = [
      inv({ id: "i1", total: 100, discount: 0, invoice_items: [line({ unit_cost: 300, qty: 1, total: 100 })] }),
    ];
    const rank = profitRanking(invoices, [], "custom", win)!;
    expect(rank.invoices[0]!.profit).toBe(-200);
    expect(unknownProfitLines(rank, "invoice")).toBe(0);
  });
});
