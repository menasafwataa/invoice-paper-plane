import { describe, it } from "vitest";
import { applyQueuedInvoiceWrites, applyPendingStock } from "./pending";
import { agingBuckets, salesInMonth, salesOnDay } from "./accounting";
import type { Invoice, Payment, Product } from "./types";

/**
 * قياس الوزن على نفس أحجام بيانات مينا (٢٠ ديسمبر ٢٠٢٦): ١٠٧٣٢ فاتورة · ٦٧ ألف بند · ٤٠٠٠ صنف ·
 * ٣٣٠٠ سند. القياس على الدوال الحقيقية اللي الشاشات بتستخدمها، مش على تقديرات.
 */
const INVOICES = 10_732;
const LINES = 67_000;
const PRODUCTS = 4_000;
const PAYMENTS = 3_300;

const ms = (f: () => void, runs = 3) => {
  const times: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    const t = performance.now();
    f();
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  return Math.round(times[Math.floor(times.length / 2)]! * 10) / 10;
};

const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 47 * 60_000).toISOString();

function makeInvoices(): Invoice[] {
  const out: Invoice[] = [];
  for (let i = 0; i < INVOICES; i += 1) {
    out.push({
      id: `inv-${i}`,
      number: String(1000 + i),
      invoice_type: i % 7 === 0 ? "purchase" : i % 11 === 0 ? "sale_return" : i % 3 === 0 ? "credit_sale" : "cash_sale",
      party_id: `party-${i % 400}`,
      party_name: `عميل رقم ${i % 400} اسم طويل شوية`,
      party_phone: "01000000000",
      subtotal: 1000 + i,
      discount: i % 5,
      extra_total: 0,
      total: 1000 + i,
      paid_amount: i % 2 ? 0 : 500,
      notes: null,
      stock_applied: true,
      created_at: day(i),
      updated_at: day(i),
      created_by: "user-1",
      branch_id: null,
    } as unknown as Invoice);
  }
  return out;
}

function makeLines() {
  const out: Array<{ id: string; invoice_id: string; product_id: string; qty: number; price: number; total: number }> = [];
  for (let i = 0; i < LINES; i += 1) {
    out.push({ id: `line-${i}`, invoice_id: `inv-${i % INVOICES}`, product_id: `p-${i % PRODUCTS}`, qty: (i % 5) + 1, price: 10 + (i % 300), total: ((i % 5) + 1) * (10 + (i % 300)) });
  }
  return out;
}

function makeProducts(): Product[] {
  const out: Product[] = [];
  for (let i = 0; i < PRODUCTS; i += 1) {
    out.push({ id: `p-${i}`, name: `صنف رقم ${i} كرتونة`, code: `C${i}`, qty: i % 50, unit: "قطعة", sale_price: 10 + i, cost_price: 5 + i } as unknown as Product);
  }
  return out;
}

function makePayments(): Payment[] {
  const out: Payment[] = [];
  for (let i = 0; i < PAYMENTS; i += 1) {
    out.push({ id: `pay-${i}`, party_id: `party-${i % 400}`, amount: 100 + i, method: "cash", paid_at: day(i * 3), created_at: day(i * 3), notes: null } as unknown as Payment);
  }
  return out;
}

describe("قياس الوزن", () => {
  it("الأرقام", () => {
    const before = process.memoryUsage().heapUsed;
    const invoices = makeInvoices();
    const lines = makeLines();
    const products = makeProducts();
    const payments = makePayments();
    const afterBuild = process.memoryUsage().heapUsed;

    const invJson = JSON.stringify(invoices);
    const linesJson = JSON.stringify(lines);
    const prodJson = JSON.stringify(products);
    const payJson = JSON.stringify(payments);

    const parseMs = ms(() => {
      JSON.parse(invJson);
      JSON.parse(linesJson);
      JSON.parse(prodJson);
      JSON.parse(payJson);
    });

    const sorted = ms(() => {
      const copy = [...invoices];
      copy.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    });

    const search = ms(() => {
      const q = "عميل رقم 12";
      invoices.filter((i) => `${i.party_name ?? ""} ${i.number ?? ""}`.toLowerCase().includes(q)).slice(0, 50);
    });

    const daySales = ms(() => salesOnDay(invoices, "2025-01-05"));
    const monthSales = ms(() => salesInMonth(invoices, "2025-03"));
    const agingAll = ms(() => {
      for (let p = 0; p < 400; p += 1) agingBuckets(`party-${p}`, 0, invoices, payments, "customer");
    });
    const stock = ms(() => applyPendingStock(products, [], []));
    const queued = ms(() => applyQueuedInvoiceWrites(invoices, [], []));

    // مسار الكتابة: البرنامج بيعمل snapshot لكل اللستات ويحوّله JSON مع كل تعديل.
    const snapshot = { invoices, invoice_items: lines, products, payments };
    const writeMs = ms(() => JSON.stringify(snapshot));
    // التكلفة الحالية لتغيير فاتورة واحدة: اللستة كلها بتتحوّل JSON وتتكتب من جديد.
    const oneInvoiceWriteMs = ms(() => JSON.stringify(invoices));
    // الهدف بعد المرحلة (١): الصف اللي اتغيّر بس.
    const oneRowWriteMs = ms(() => JSON.stringify(invoices[0]));
    const afterParse = process.memoryUsage().heapUsed;
    const mb = (n: number) => Math.round((n / 1024 / 1024) * 10) / 10;

    console.log("PERF", JSON.stringify({
      rows: { invoices: invoices.length, lines: lines.length, products: products.length, payments: payments.length },
      jsonMB: { invoices: mb(invJson.length), lines: mb(linesJson.length), products: mb(prodJson.length), payments: mb(payJson.length), total: mb(invJson.length + linesJson.length + prodJson.length + payJson.length) },
      heapMB: { built: mb(afterBuild - before), allLoaded: mb(afterParse - before) },
      ms: { parseAll: parseMs, stringifyWholeMirror: writeMs, writeAfterOneInvoiceChange: oneInvoiceWriteMs, writeOneRow: oneRowWriteMs, sortInvoices: sorted, searchFilter: search, salesOnDay: daySales, salesInMonth: monthSales, aging400Parties: agingAll, applyPendingStock: stock, applyQueuedWrites: queued },
    }, null, 1));
  }, 120_000);
});
