import { describe, expect, it } from "vitest";
import { rateText, repPerformance, topPerformer, type PerformanceInput } from "./rep-performance";

/**
 * أداء المناديب: كل رقم بيتحسب من مستندات الجهاز، والفترة بتتقاس بأيام القاهرة.
 * الاختبارات بتقفل تعريفات الأرقام اللي التقرير بيطبعها.
 */

const A = "rep-a";
const B = "rep-b";

const input = (over: Partial<PerformanceInput> = {}): PerformanceInput => ({
  memberIds: [A, B],
  invoices: [],
  payments: [],
  ...over,
});

describe("rep performance", () => {
  it("counts a rep's sales, returns, customers and average invoice", () => {
    const rows = repPerformance(
      input({
        invoices: [
          { id: "cash-1", invoice_type: "cash_sale", total: 300, paid_amount: 300, created_at: "2026-12-15T10:00:00+02:00", created_by: A, party_id: "c1" },
          { invoice_type: "credit_sale", total: 1000, paid_amount: 200, created_at: "2026-12-15T11:00:00+02:00", created_by: A, party_id: "c2" },
          // the same customer again is not a new customer
          { invoice_type: "credit_sale", total: 500, paid_amount: 0, created_at: "2026-12-15T12:00:00+02:00", created_by: A, party_id: "c2" },
          { invoice_type: "sale_return", total: 100, paid_amount: 0, created_at: "2026-12-15T13:00:00+02:00", created_by: A, party_id: "c1", ref_invoice_id: "cash-1" },
          // a purchase is not a sale and never counts as one
          { invoice_type: "purchase", total: 9000, paid_amount: 0, created_at: "2026-12-15T14:00:00+02:00", created_by: A },
        ],
        payments: [
          { party_type: "customer", amount: 400, created_at: "2026-12-15T15:00:00+02:00", created_by: A },
          { party_type: "customer", amount: 50, direction: "out", created_at: "2026-12-15T16:00:00+02:00", created_by: A },
          { party_type: "supplier", amount: 7000, created_at: "2026-12-15T17:00:00+02:00", created_by: A },
        ],
      }),
    );
    const a = rows.find((r) => r.memberId === A)!;
    expect(a.sales).toBe(1800); // 300 + 1000 + 500
    expect(a.returns).toBe(100);
    expect(a.netSales).toBe(1700);
    expect(a.invoiceCount).toBe(3);
    // **R14 (١٩ ديسمبر ٢٠٢٦):** البسط مجموع فواتير البيع (٣٠٠+١٠٠٠+٥٠٠ = ١٨٠٠) على عددها ٣ = ٦٠٠.
    // قبل كده كان صافي البيع (١٧٠٠) على ٣ = ٥٦٦٫٦٧، فمتوسط الفاتورة كان بيتغيّر لما يرجع مرتجع —
    // وده مش متوسط فاتورة، ده متوسط صافي.
    expect(a.avgInvoice).toBeCloseTo(600, 2);
    // 300 + 200 + 0 paid on the invoices، زائد 400 − 50 سندات. المرتجع ١٠٠ ما بيخصمش من التحصيل:
    // الفلوس اللي رجعت بتتحسب من سند الصرف بس (قرار مينا ١٨ ديسمبر ٢٠٢٦).
    expect(a.collected).toBe(850);
    expect(a.collectionRate).toBeCloseTo(850 / 1700, 4);
    expect(a.customers).toBe(2);
  });

  it("leaves the rate empty instead of printing zero when there were no sales", () => {
    const rows = repPerformance(input({ memberIds: [B] }));
    expect(rows[0]!.collectionRate).toBeNull();
    expect(rateText(rows[0]!.collectionRate)).toBe("—");
    expect(topPerformer(rows)).toBeNull();
  });

  it("measures the period by Cairo days, both ends included", () => {
    const rows = repPerformance(
      input({
        memberIds: [A],
        fromDay: "2026-12-15",
        toDay: "2026-12-15",
        invoices: [
          // 00:30 on the 15th in Cairo (22:30 UTC on the 14th): inside
          { invoice_type: "cash_sale", total: 100, paid_amount: 100, created_at: "2026-12-14T22:30:00Z", created_by: A, party_id: "c1" },
          // 01:00 on the 16th in Cairo: outside
          { invoice_type: "cash_sale", total: 200, paid_amount: 200, created_at: "2026-12-15T23:00:00Z", created_by: A, party_id: "c1" },
        ],
      }),
    );
    expect(rows[0]!.sales).toBe(100);
  });

  it("never credits a document with no owner to a rep", () => {
    const rows = repPerformance(
      input({
        memberIds: [A],
        invoices: [{ invoice_type: "cash_sale", total: 500, paid_amount: 500, created_at: "2026-12-15T10:00:00+02:00", party_id: "c1" }],
      }),
    );
    expect(rows[0]!.sales).toBe(0);
    expect(rows[0]!.customers).toBe(0);
  });

  it("names the rep with the highest net sales as the top performer", () => {
    const rows = repPerformance(
      input({
        invoices: [
          { invoice_type: "cash_sale", total: 100, paid_amount: 100, created_at: "2026-12-15T10:00:00+02:00", created_by: A, party_id: "c1" },
          { invoice_type: "cash_sale", total: 900, paid_amount: 900, created_at: "2026-12-15T10:00:00+02:00", created_by: B, party_id: "c2" },
        ],
      }),
    );
    expect(topPerformer(rows)?.memberId).toBe(B);
  });

  it("writes a rate as a whole percentage", () => {
    expect(rateText(0.784)).toBe("78٪");
    expect(rateText(1)).toBe("100٪");
  });
});
