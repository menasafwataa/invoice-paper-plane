import { beforeEach, describe, expect, it } from "vitest";
import { buildDeviceBackup } from "./backup";
import { resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";

/**
 * **جداول المخزون في النسخة** (٢٥ ديسمبر ٢٠٢٦، بيانات الجهاز: ١١ صنفًا و`products` مش في الملف،
 * و`stock_movements`/`product_stock` صفر صفوف، والكمية على الشاشة ٥٧ والمخزون ٠).
 */
const USER = "u-stock-export";

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("ocache-v2:last", USER);
  resetOfflineCacheForTests();
});

describe("تصدير جداول المخزون", () => {
  it("products و stock_movements و product_stock بيدخلوا الملف", async () => {
    const seed: Record<string, unknown[]> = {
      products: [{ id: "pr-1", name: "بطاطس", price: 10, cost_price: 6, qty: 57 }],
      customers: [{ id: "c1", name: "أحمد علي" }],
      suppliers: [{ id: "s1", name: "مورد" }],
      invoices: [{ id: "inv-1", number: "00001", total: 100, paid_amount: 100, invoice_type: "cash_sale", created_at: "2026-12-24T09:00:00.000Z" }],
      invoice_items: [{ id: "it-1", invoice_id: "inv-1", product_id: "pr-1", qty: 1, price: 100, total: 100 }],
      payments: [{ id: "p-1", amount: 100, direction: "in", method: "نقدي", created_at: "2026-12-24T09:00:00.000Z" }],
      stock_movements: [{ id: "m-1", kind: "count", product_id: "pr-1", qty: 57, created_at: "2026-12-24T09:00:00.000Z" }],
      product_stock: [{ id: "ps-1", product_id: "pr-1", warehouse_id: "w-1", qty: 57 }],
    };
    for (const [key, rows] of Object.entries(seed)) {
      await writeOfflineEntry(USER, key, { data: rows, savedAt: Date.now() });
    }
    const file = (await buildDeviceBackup()) as Record<string, unknown>;
    expect(Array.isArray(file["products"])).toBe(true);
    expect((file["products"] as unknown[]).length).toBeGreaterThan(0);
    expect(Array.isArray(file["stock_movements"])).toBe(true);
    expect((file["stock_movements"] as unknown[]).length).toBe(1);
  });
});
