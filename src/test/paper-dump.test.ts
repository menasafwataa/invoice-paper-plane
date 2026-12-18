/**
 * ورق المراجعة: بيولّد HTML كل مستند مطبوع من نفس دوال share.ts اللي البرنامج بيطبع بيها،
 * ويكتبهم في /downloads/paper/*.html عشان تترندر بمتصفح حقيقي وتتشاف بالعين.
 *
 * التشغيل: npx vitest run src/test/paper-dump.test.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  accountsSummaryHtml,
  collectionsHtml,
  invoiceHtml,
  inventoryHtml,
  orderHtml,
  quotationHtml,
  reportHtml,
  statementHtml,
  voucherHtml,
} from "@/lib/share";
import type { AppSettings, Invoice, InvoiceItem, Payment } from "@/lib/types";

const OUT = "/downloads/paper";
mkdirSync(OUT, { recursive: true });

const iso = new Date().toISOString();
const settings = {
  store_name: "شركة ايس جولد",
  currency: "EGP",
  currency_code: "EGP",
  phone: "01000000000",
  address: "القاهرة",
  tax_rate: 0,
  tax_number: null,
  logo_path: null,
} as unknown as AppSettings;

const line = (id: string, qty: number, price: number, cost: number, name: string): InvoiceItem =>
  ({ id, invoice_id: "i1", product_id: "p1", product_name: name, unit: "قطعة", qty, price, total: qty * price, unit_cost: cost, unit_factor: 1, discount: 0 }) as unknown as InvoiceItem;

const items = [line("l1", 2, 166, 158, "اطياب استربس ١ كيلو"), line("l2", 3, 322, 300, "شاي العروسة ٢٥٠ جم")];
const invoice = {
  id: "i1", number: "90001", invoice_type: "credit_sale", party_id: "c1", party_name: "عميل تجريبي أول",
  subtotal: 1298, discount: 50, extra_total: 25, total: 1273, paid_amount: 300, created_at: iso,
  notes: "ملاحظة على الفاتورة", stock_applied: true, invoice_items: items,
} as unknown as Invoice;
const balance = { previous: 1000, effect: 1273, remaining: 973, current: 1973 } as never;

const write = (name: string, html: string) => writeFileSync(`${OUT}/${name}.html`, html, "utf8");
const wrap = (inner: string) => `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>body{font-family:sans-serif;padding:8px}</style></head><body>${inner}</body></html>`;

describe("ورق المراجعة", () => {
  it("بيولّد كل مستند مطبوع", () => {
    const files: string[] = [];
    const put = (name: string, inner: string) => { write(name, wrap(inner)); files.push(`${name}: ${inner.length} حرف`); };

    put("invoice-a4", invoiceHtml(invoice, items, settings, balance));
    put("invoice-58", invoiceHtml(invoice, items, settings, balance, "thermal58" as never));

    const payment = {
      id: "pay1", party_type: "customer", party_id: "c1", party_name: "عميل تجريبي أول", amount: 500,
      method: "cash", direction: "in", created_at: iso, notes: null, invoice_id: null, number: "12",
    } as unknown as Payment;
    put("voucher", voucherHtml(settings, payment, "عميل تجريبي أول", 1473));

    const rows = [
      { label: "فاتورة 90001", date: iso, debit: 1273, credit: 0, balance: 2273, info: false },
      { label: "سند قبض 12", date: iso, debit: 0, credit: 300, balance: 1973, info: false },
    ] as never;
    put("statement", statementHtml("كشف حساب", "عميل تجريبي أول", rows, 1973, "EGP", "", settings));

    put("report", reportHtml("شركة ايس جولد", "١ ديسمبر — ١٨ ديسمبر ٢٠٢٦", [["بيع نقدي", "1,500.00"], ["بيع آجل", "1,273.00"], ["الإجمالي", "2,773.00"]], "EGP"));

    put("order", orderHtml({ customerName: "عميل تجريبي أول", customerPhone: "01111111111", deliveryDate: "2026-12-18", notes: null }, items, settings));

    const quotation = { id: "q1", number: "Q-1", party_name: "عميل تجريبي أول", created_at: iso, total: 1298, items } as never;
    put("quotation", quotationHtml(quotation, settings));

    put("inventory", inventoryHtml("شركة ايس جولد", [
      { name: "اطياب استربس ١ كيلو", unit: "قطعة", qty: 10, cost: 158 },
      { name: "شاي العروسة ٢٥٠ جم", unit: "قطعة", qty: 4, cost: 300 },
    ], "EGP", settings));

    put("accounts-summary", accountsSummaryHtml("شركة ايس جولد", [
      { title: "العملاء", rows: [{ name: "عميل تجريبي أول", balance: 1973, phone: null }, { name: "عميل تجريبي تاني", balance: 250, phone: null }] },
      { title: "الموردين", rows: [{ name: "مورد تجريبي", balance: -400, phone: null }] },
    ] as never, "EGP", settings));

    put("collections", collectionsHtml("شركة ايس جولد", "التحصيلات وأعمار الديون", [
      { name: "عميل تجريبي أول", owed: 1973, oldestDays: 12, d0_30: 1973, d31_60: 0, d61_90: 0, over90: 0 },
      { name: "عميل تجريبي تاني", owed: 250, oldestDays: 45, d0_30: 0, d31_60: 250, d61_90: 0, over90: 0 },
    ], "EGP", settings, 2223));

    console.log("\n=== الورق اللي اتولد ===\n" + files.join("\n") + "\n");
    expect(files.length).toBe(10);
  });
});
