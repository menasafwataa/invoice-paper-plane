import { describe, expect, it } from "vitest";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **وزن شاشة الفاتورة في الذاكرة** (٢٠ ديسمبر ٢٠٢٦، مينا: «البرنامج بيطلع من الفاتورة لوحده»).
 *
 * أندرويد بيقتل الـWebView لما الذاكرة تقرب من السقف، والبرنامج بيقفل من غير أي رسالة. الحارس ده
 * بيقيس وزن اللي شاشة الإدخال بتحمّله على أحجام مينا (١٠٧٣٢ فاتورة + ٦٧ ألف بند + ٤ آلاف صنف)،
 * وبيفشل لو عدّى السقف اللي بنتفق عليه.
 */
const N_INV = 10_732;
const LINES_PER = 6;
const N_PRODUCTS = 4_000;
/** ميزانية الشاشة: أقل من كده بكتير من سقف أندرويد للـWebView (~٢٥٠–٥٠٠ ميجا). */
const BUDGET_MB = 120;

const heapMB = () => Math.round((process.memoryUsage().heapUsed / 1024 / 1024) * 10) / 10;

function buildInvoices(): Invoice[] {
  const out: Invoice[] = [];
  for (let i = 0; i < N_INV; i += 1) {
    const items: InvoiceItem[] = Array.from({ length: LINES_PER }, (_, k) => ({
      id: `l-${i}-${k}`,
      invoice_id: `inv-${i}`,
      product_id: `p-${(i + k) % N_PRODUCTS}`,
      product_name: `صنف رقم ${(i + k) % N_PRODUCTS}`,
      qty: 2,
      price: 100 + k,
      total: 200 + 2 * k,
      unit: "قطعة",
      unit_factor: 1,
    })) as unknown as InvoiceItem[];
    out.push({
      id: `inv-${i}`,
      number: String(1000 + i),
      invoice_type: i % 7 === 0 ? "purchase" : "credit_sale",
      party_id: `c${i % 400}`,
      party_name: `عميل ${i % 400}`,
      party_phone: "01000000000",
      subtotal: 700,
      discount: 0,
      extra_total: 0,
      total: 700,
      paid_amount: 0,
      notes: null,
      stock_applied: true,
      created_at: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString(),
      invoice_items: items,
    }) as unknown as Invoice;
  }
  return out;
}

describe("وزن شاشة الفاتورة في الذاكرة", () => {
  it(`الفاتورة والبنود والأصناف تحت ${BUDGET_MB} ميجا`, () => {
    const start = heapMB();
    const invoices = buildInvoices();
    const products = Array.from({ length: N_PRODUCTS }, (_, i) => ({ id: `p-${i}`, name: `صنف ${i}`, qty: 10, sale_price: 100, cost_price: 70 }));
    const after = heapMB();
    const used = Math.round((after - start) * 10) / 10;
    console.log(`[قياس] ${N_INV} فاتورة × ${LINES_PER} بند + ${N_PRODUCTS} صنف: ${used} ميجا (الـheap كله ${after} ميجا)`);
    expect(invoices).toHaveLength(N_INV);
    expect(products).toHaveLength(N_PRODUCTS);
    expect(used).toBeLessThan(BUDGET_MB);
  }, 120_000);
});
