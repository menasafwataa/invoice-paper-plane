import { describe, expect, it } from "vitest";
import { expectedInvoiceMovements } from "./stock-reconcile";
import type { Invoice, InvoiceItem } from "./types";

/**
 * **الفاتورة النقدية والآجلة بتحرّك المخزون** (٢٢ ديسمبر ٢٠٢٦).
 *
 * `STOCK_TYPES` في `stock-reconcile.ts` كان فيه `"sale"` — وده **مش نوع موجود** في البرنامج (الأنواع
 * `cash_sale` و`credit_sale`). يعني كل فواتير البيع كانت مستبعدة من تسوية المخزون، والحركة الناقصة
 * بتاعتها عمرها ما كانت هتتكتب.
 */
const item = { id: "l1", invoice_id: "i1", product_id: "p1", qty: 2 } as unknown as InvoiceItem;

function invoicesOf(type: string): Invoice[] {
  return [{ id: "i1", invoice_type: type, created_at: "2026-12-22T10:00:00Z", invoice_items: [item] } as unknown as Invoice];
}

describe("تسوية المخزون بتشمل البيع النقدي والآجل", () => {
  it("فاتورة نقدي ليها حركة متوقعة", () => {
    const rows = expectedInvoiceMovements(invoicesOf("cash_sale"), new Map());
    expect(rows.length).toBe(1);
    expect(rows[0]!.qty).toBe(-2);
  });

  it("فاتورة آجل ليها حركة متوقعة", () => {
    const rows = expectedInvoiceMovements(invoicesOf("credit_sale"), new Map());
    expect(rows.length).toBe(1);
    expect(rows[0]!.qty).toBe(-2);
  });

  it("والشراء والمرتجعات زي ما هم", () => {
    expect(expectedInvoiceMovements(invoicesOf("purchase"), new Map())[0]!.qty).toBe(2);
    expect(expectedInvoiceMovements(invoicesOf("sale_return"), new Map())[0]!.qty).toBe(2);
    expect(expectedInvoiceMovements(invoicesOf("purchase_return"), new Map())[0]!.qty).toBe(-2);
  });
});
