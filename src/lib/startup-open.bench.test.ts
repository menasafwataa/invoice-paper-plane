import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { readAll, balancesOfParties } from "./read-all";
import { invoicesForScreen } from "./data";
import { forgetInvoiceDocuments, resetOfflineCacheForTests, writeOfflineEntry } from "./offline-cache";
import { setLocalOnly } from "./local-only";

/**
 * **قياس الفتح** (٢٧ ديسمبر ٢٠٢٦): إيه اللي بيتقرا أول ما البرنامج يفتح، وكام مللي وكام ميجا.
 *
 * تقرير مش حارس: بيتشغّل بالأمر `BENCH_OPEN=1 npx vitest run src/lib/startup-open.bench.test.ts`.
 * بيحط على الجهاز نفس أحجام مينا (١٠٬٨٠٥ مستند · ٦٧ ألف بند · ٣٬٨٧٥ سند · ٣٩٩ صنف · ٢١٤ طرف)،
 * وبعدها بينفّذ **نفس الدوال** اللي الرئيسية والأرصدة بتندهها في أول فتحة، وبيطبع الوقت والذاكرة
 * لكل خطوة. الأرقام اللي بيتطبعها هي المرجع: أي إصلاح لازم يقلّل الوقت/الذاكرة ويسيب نفس النتيجة.
 */
vi.mock("./scope", () => ({ cacheScope: () => "company-1" }));

const UID = "u-open";
const N_INV = 10_805;
const N_LINES = 67_000;
const N_PAY = 3_875;
const N_PRODUCTS = 399;
const N_CUSTOMERS = 204;
const N_SUPPLIERS = 10;

const MB = (b: number) => Math.round((b / 1024 / 1024) * 10) / 10;
const heap = () => MB(process.memoryUsage().heapUsed);
const now = () => performance.now();
const bytes = (v: unknown) => (typeof v === "string" ? v.length : (JSON.stringify(v)?.length ?? 0));

function header(i: number) {
  return {
    id: `inv-${i}`,
    number: String(10000 + i),
    invoice_type: i % 9 === 0 ? "purchase" : i % 13 === 0 ? "return_sale" : i % 3 === 0 ? "cash_sale" : "credit_sale",
    party_id: `c${i % N_CUSTOMERS}`,
    party_name: `عميل ${i % N_CUSTOMERS}`,
    subtotal: 700,
    discount: 0,
    discount_kind: "amount",
    discount_pct: 0,
    extra_total: 0,
    total: 700,
    paid_amount: i % 3 === 0 ? 700 : 0,
    refund_kind: null,
    refund_cash: 0,
    notes: null,
    ref_invoice_id: null,
    stock_applied: true,
    warehouse_id: "w1",
    company_id: "co",
    created_by: "u1",
    branch_id: "b1",
    created_at: new Date(Date.UTC(2025, 0, 1) + i * 3_600_000).toISOString(),
  };
}

const linesOf = (i: number) =>
  Array.from({ length: i < N_LINES % N_INV ? Math.ceil(N_LINES / N_INV) : Math.floor(N_LINES / N_INV) }, (_, k) => ({
    id: `l-${i}-${k}`,
    invoice_id: `inv-${i}`,
    product_id: `p${(i + k) % N_PRODUCTS}`,
    product_name: `صنف ${(i + k) % N_PRODUCTS}`,
    qty: 2,
    price: 100,
    total: 200,
    discount: 0,
    unit: "قطعة",
    unit_cost: 70,
    promo_discount: 0,
    unit_factor: 1,
  }));

describe("قياس الفتح", () => {
  it("بيطبع وقت وذاكرة كل خطوة في أول فتحة", async () => {
    if (!process.env["BENCH_OPEN"]) {
      expect(true).toBe(true);
      return;
    }
    setLocalOnly(true);
    resetOfflineCacheForTests();

    const invoices = Array.from({ length: N_INV }, (_, i) => header(i));
    const docs = Array.from({ length: N_INV }, (_, i) => ({ ...header(i), invoice_items: linesOf(i) }));
    const payments = Array.from({ length: N_PAY }, (_, i) => ({
      id: `pay-${i}`,
      party_id: `c${i % N_CUSTOMERS}`,
      party_type: "customer",
      direction: "in",
      amount: 500,
      method: "نقدي",
      paid_at: new Date(Date.UTC(2025, 5, 1) + i * 60_000).toISOString(),
      invoice_id: null,
    }));
    const products = Array.from({ length: N_PRODUCTS }, (_, i) => ({ id: `p${i}`, name: `صنف ${i}`, code: `C${i}`, unit: "قطعة", sale_price: 100, cost_price: 70, qty: 10, min_qty: 0 }));
    const customers = Array.from({ length: N_CUSTOMERS }, (_, i) => ({ id: `c${i}`, name: `عميل ${i}`, phone: "01000000000", opening_balance: 0 }));
    const suppliers = Array.from({ length: N_SUPPLIERS }, (_, i) => ({ id: `s${i}`, name: `مورد ${i}`, phone: "01000000001", opening_balance: 0 }));

    console.log(
      `[حجم البيانات] رؤوس الفواتير ${MB(bytes(invoices))} ميجا · المستندات (بالبنود) ${MB(bytes(docs))} ميجا · ` +
        `السندات ${MB(bytes(payments))} ميجا · الأصناف ${MB(bytes(products))} ميجا · الأطراف ${MB(bytes(customers) + bytes(suppliers))} ميجا`,
    );

    const savedAt = Date.now();
    await writeOfflineEntry(UID, "invoices", { data: invoices, savedAt } as never);
    await writeOfflineEntry(UID, "invoices_full", { data: invoices, savedAt } as never);
    await writeOfflineEntry(UID, "payments", { data: payments, savedAt } as never);
    await writeOfflineEntry(UID, "products", { data: products, savedAt } as never);
    await writeOfflineEntry(UID, "customers", { data: customers, savedAt } as never);
    await writeOfflineEntry(UID, "suppliers", { data: suppliers, savedAt } as never);
    // صف مستند لكل فاتورة — نفس اللي الحفظ بيكتبه (`invoice:<id>`).
    for (let i = 0; i < N_INV; i += 1) await writeOfflineEntry(UID, `invoice:inv-${i}`, { data: docs[i], savedAt } as never);
    forgetInvoiceDocuments();
    const seeded = heap();
    console.log(`[بعد الزرع] الذاكرة ${seeded} ميجا`);

    // ١) أول نداء لمسار شاشة الفواتير (اللي `invoicesQuery` بيعمله في الوضع المحلي)
    let t0 = now();
    const rows1 = await invoicesForScreen(UID);
    console.log(`[١] invoicesForScreen — أول نداء: ${Math.round((now() - t0) * 10) / 10} مللي · ${rows1.length} صف · الذاكرة ${heap()} ميجا`);

    // ٢) نفس النداء تاني في نفس الفتحة (الأرصدة + الرئيسية + readAll بينادوه)
    t0 = now();
    const rows2 = await invoicesForScreen(UID);
    console.log(`[٢] invoicesForScreen — نداء تاني: ${Math.round((now() - t0) * 10) / 10} مللي · ${rows2.length} صف · الذاكرة ${heap()} ميجا`);
    console.log(`[٢ب] نفس الصفوف بالمرجع؟ ${rows1 === rows2}`);

    // ٣) السندات والقراءة الموحّدة
    t0 = now();
    const pays = await readAll("payments");
    console.log(`[٣] readAll(payments): ${Math.round((now() - t0) * 10) / 10} مللي · ${pays.length} صف · الذاكرة ${heap()} ميجا`);

    // ٤) الأرصدة — اللي `partyBalancesQuery` بيعمله
    t0 = now();
    const map = await balancesOfParties();
    console.log(`[٤] balancesOfParties: ${Math.round((now() - t0) * 10) / 10} مللي · ${map.size} طرف · الذاكرة ${heap()} ميجا`);

    // ٥) الخريطة اللي الشاشة بتحسبها من نفس الصفوف (تكلفة بناء الخريطة لوحدها)
    t0 = now();
    const sum = [...map.values()].reduce((a, b) => a + b, 0);
    console.log(`[٥] مجموع الأرصدة ${Math.round(sum)} · ${Math.round((now() - t0) * 10) / 10} مللي`);

    console.log(`[الخلاصة] الذاكرة بعد مسار الفتح: ${heap()} ميجا (قبل الفتح ${seeded} ميجا)`);
    expect(rows1.length).toBe(N_INV);
  }, 600_000);
});
