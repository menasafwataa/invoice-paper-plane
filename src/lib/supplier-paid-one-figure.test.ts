import { readFileSync } from "node:fs";
import type { Invoice } from "./types";
import { buildReport } from "./accounting";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "@/test/strip-comments";

const REPORTS = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/reports.tsx"), "utf8");

/**
 * «مدفوعات للموردين» رقم واحد في التقرير كله (٢٠ ديسمبر ٢٠٢٦).
 *
 * كان في رقمين لنفس السطر: الكارت على الشاشة بياخد الإجمالي اللي خرج (`supplierMoney.paid` = ٤٥٠)،
 * والإكسل والواتساب بياخدوا الصافي (`r.supplierPaid` = ٣٠٠). مينا قرر: **الصافي**، واللافتة تحت
 * الكارت تشرح إن جزء رجع من مرتجع شراء. المصدر الوحيد بقى `r.supplierPaid`.
 *
 * جانب العملاء أصلاً صح: `r.cashIn -= refundCash` وكارت «رد كاش لعميل» بيقول «مخصومة من المحصّل».
 */
describe("مدفوعات للموردين — رقم واحد", () => {
  it("الكارت على الشاشة بياخد الصافي", () => {
    const line = REPORTS.split("\n").find((l) => l.includes("MetricCard") && l.includes('t("مدفوعات للموردين")'));
    expect(line).toBeTruthy();
    expect(line).toContain("value={r.supplierPaid}");
    expect(line).not.toContain("supplierMoney.paid");
  });

  it("النص والواتساب بياخدوا نفس الرقم", () => {
    expect(stripComments(REPORTS)).not.toContain("supplierMoney.paid");
    const textLines = REPORTS.split("\n").filter((l) => l.includes('t("مدفوعات للموردين")') && l.includes("moneyWithCurrency"));
    expect(textLines.length).toBeGreaterThan(0);
    for (const line of textLines) expect(line).toContain("r.supplierPaid");
  });

  it("اللافتة بتشرح المرتجع بدل ما تغيّر الرقم", () => {
    expect(REPORTS).toContain("رجعت من مرتجع شراء");
  });
});

/**
 * تقرير المبيعات كان بيدي «مدفوعات للموردين» صفر: `r` مبني على فواتير جانب التقرير، ومفيش فيها
 * ولا فاتورة شراء. الفلوس دي بتتحسب على كل المستندات، والعدّ والإجماليات تفضل على الجانب.
 * (٢٠ ديسمبر ٢٠٢٦)
 */
describe("مدفوعات للموردين في تقرير المبيعات", () => {
  const invoice = (over: Partial<Invoice>): Invoice =>
    ({
      id: "x",
      invoice_type: "cash_sale",
      total: 0,
      paid_amount: 0,
      refund_cash: 0,
      created_at: "2026-12-20T09:00:00.000Z",
      invoice_items: [],
      ...over,
    }) as unknown as Invoice;

  it("شراء ٤٥٠ + مرتجع ١٥٠ كاش ⇒ ٣٠٠ في التقريرين", () => {
    const purchase = invoice({ id: "p", invoice_type: "purchase", total: 450, paid_amount: 450 });
    const ret = invoice({ id: "r", invoice_type: "purchase_return", total: 150, paid_amount: 0, refund_cash: 150 });
    const sale = invoice({ id: "s", total: 500, paid_amount: 500 });
    const all = [purchase, ret, sale];
    // تقرير المبيعات: فواتير الجانب فيها البيع بس.
    const sales = buildReport([sale], [], [], "all", new Date("2026-12-21T00:00:00.000Z"), [], null, [], all);
    expect(sales.supplierPaid).toBe(300);
    const purchases = buildReport([purchase, ret], [], [], "all", new Date("2026-12-21T00:00:00.000Z"), [], null, [], all);
    expect(purchases.supplierPaid).toBe(300);
  });

  it("الشاشة بتبعت كل المستندات للتقرير", () => {
    expect(REPORTS).toMatch(/buildReport\([\s\S]{0,220}refInvoices, allInvoices\)/);
  });
});
