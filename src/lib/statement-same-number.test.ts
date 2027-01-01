import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { statementRows } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import { statementInvoicesFor, statementPaymentsFor } from "./statement-docs";
import type { Invoice, Payment } from "./types";

/**
 * عميل واحد، رقمين: القايمة «رصيد للعميل (له): 105» والكشف «المستحق على العميل 0».
 *
 * القايمة بتحسب من مستندات الجهاز (فواتير + سندات + الطابور)، والكشف كان بيقرا صفوف الطرف من
 * السيرفر لوحدها — فأي مستند على الجهاز ولسه ما اترفعش كان بيغيب عن الكشف (مينا، 16 ديسمبر).
 */
const party = { id: "p1", name: "الحاج أحمد الشراقوة", opening_balance: 0 };
const cash = (over: Partial<Invoice> = {}): Invoice =>
  ({
    id: "i-02005",
    invoice_type: "cash_sale",
    party_id: "p1",
    total: 2420,
    paid_amount: 2420,
    created_at: "2026-12-10T10:00:00.000Z",
    ...over,
  }) as Invoice;
const pay = (over: Partial<Payment> = {}): Payment =>
  ({
    id: "pay-1",
    party_id: "p1",
    party_type: "customer",
    direction: "in",
    amount: 2420,
    created_at: "2026-12-10T11:00:00.000Z",
    ...over,
  }) as Payment;

describe("كشف الحساب والقايمة بيقولوا نفس الرقم", () => {
  it("مستند على الجهاز لسه ما اترفعش بيتحسب في الكشف زي القايمة", () => {
    // السيرفر: فاتورة نقدية 2,420 مدفوعة بالكامل → صفر.
    const own: Invoice[] = [cash()];
    // الجهاز: نفس الاتنين + مرتجع بيع 105 لسه في الطابور (مش على السيرفر).
    const device: Invoice[] = [cash(), cash({ id: "i-ret-1", invoice_type: "sale_return", total: 105, paid_amount: 0 })];
    // الدفع هنا «مدفوع مع الفاتورة» جوه الفاتورة نفسها، مش سند منفصل (زي اللي مينا شافه).
    const payments: Payment[] = [];

    const statementDocs = statementInvoicesFor(own, device, "p1");
    expect(statementDocs.map((i) => i.id).sort()).toEqual(["i-02005", "i-ret-1"]);

    // رقم الكشف
    const statementBalance = statementRows("p1", party.opening_balance, statementDocs, payments, "customer").at(-1)!.balance;
    // رقم القايمة
    const listBalance = devicePartyBalances({ customers: [party], suppliers: [], invoices: device, payments }).get("customer:p1")!;

    expect(statementBalance).toBe(-105);
    expect(listBalance).toBe(-105);
    expect(statementBalance).toBe(listBalance);
  });

  it("وصف الجهاز بيكسب عند التعارض: نفس اللي القايمة بتحسبه", () => {
    // صف السيرفر قديم (مدفوع 0) واللي على الجهاز محدَّث (مدفوع 2,420).
    const own = [cash({ paid_amount: 0 })];
    const device = [cash({ paid_amount: 2420 })];
    const rows = statementInvoicesFor(own, device, "p1");
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.paid_amount)).toBe(2420);
  });

  it("من غير قايمة جهاز (جهاز جديد) الكشف بيقرا صفوف السيرفر زي الأول", () => {
    const rows = statementInvoicesFor([cash(), cash({ id: "i-2", total: 300 })], null, "p1");
    expect(rows).toHaveLength(2);
  });

  it("صفوف طرف تاني ما بتتخلطش", () => {
    const rows = statementInvoicesFor([cash()], [cash({ id: "x", party_id: "p2" })], "p1");
    expect(rows.map((i) => i.id)).toEqual(["i-02005"]);
  });

  it("والشاشة نفسها بتقرا نفس المستندات (مش صفوف السيرفر لوحدها)", () => {
    const src = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/statement.$kind.$id.tsx"), "utf8");
    // النداء الحالي: صفوف السيرفر للطرف، وبعدها مستندات الشركة، وبعدها مستندات الجهاز (٢٧ ديسمبر ٢٠٢٦).
    expect(src).toMatch(/statementInvoicesFor\(ownInvoices\.data, companyInvoices \?\? devicePartyInvoices, params\.id\)/);
    // القايمة الكبيرة بتتقرا من الكاش من غير ما الكشف ينزّلها من الأول.
    expect(src).toMatch(/useQuery\(\{ \.\.\.invoicesQuery\(\), enabled: false \}\)/);
    // والمستند اللي على الجهاز بيتقال عليه صريح.
    expect(src).toMatch(/لسه ما اترفعش/);
  });

  it("وسند على الجهاز مش في صفوف الطرف بيتحسب برضه — نفس رقم القايمة", () => {
    const invoice = cash({ paid_amount: 0 });
    const ownPays: Payment[] = [];
    const devicePays: Payment[] = [pay({ amount: 105 })];
    const docs = statementInvoicesFor([invoice], [invoice], "p1");
    const pays = statementPaymentsFor(ownPays, devicePays, "p1")!;
    const statementBalance = statementRows("p1", 0, docs, pays, "customer").at(-1)!.balance;
    const listBalance = devicePartyBalances({ customers: [party], suppliers: [], invoices: [invoice], payments: devicePays }).get("customer:p1")!;
    expect(statementBalance).toBe(listBalance);
  });

  it("ولو السندات مش معروفة، الكشف بيفضل «غير متاح» ومش بيخترع رقم", () => {
    expect(statementPaymentsFor(null, [], "p1")).toBeNull();
  });
});
