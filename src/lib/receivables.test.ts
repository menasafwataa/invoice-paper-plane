import { describe, expect, it } from "vitest";
import { receivablesReport } from "./receivables";
import type { Invoice, Party, Payment } from "./types";

/**
 * **تقرير «العملاء اللي عليهم فلوس»** (٢٩ ديسمبر ٢٠٢٦).
 *
 * القاعدة اللي التقرير اتعمل عشانها: الرقم من المستندات بنفس مفاتيح كشف الحساب. الحالة اللي
 * كشفها مينا: عميل رصيده في القايمة ١٬٢٥٥٫٥ وفي كشفه ٥٩٥٫٥ — سند قبض ٦٦٠ مربوط بمعرّف بديل
 * (`clientId`) للطرف. التقرير لازم يقرا ٥٩٥٫٥، مش ١٬٢٥٥٫٥.
 */
const party = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, name, party_type: "customer", opening_balance: 0, ...extra }) as unknown as Party;

const inv = (id: string, partyId: string, total: number, paid = 0) =>
  ({ id, party_id: partyId, invoice_type: "credit_sale", total, paid_amount: paid, created_at: "2026-12-27T10:00:00.000Z" }) as unknown as Invoice;

const voucher = (id: string, partyId: string, amount: number, at = "2026-12-27T04:43:00.000Z") =>
  ({ id, party_id: partyId, party_type: "customer", direction: "in", amount, created_at: at }) as unknown as Payment;

describe("العملاء اللي عليهم فلوس", () => {
  it("سند بمعرّف بديل للطرف بيتحسب على الطرف الأساسي (حالة الـ٦٦٠)", () => {
    const customer = party("p1", "ام صابر النجارية", { clientId: "alias-1" });
    const report = receivablesReport({
      customers: [customer],
      invoices: [inv("i1", "p1", 1255.5)],
      payments: [voucher("v1", "alias-1", 660)],
    });
    expect(report.owing).toHaveLength(1);
    expect(report.owing[0]!.balance).toBeCloseTo(595.5, 2);
    expect(report.total).toBeCloseTo(595.5, 2);
  });

  it("الترتيب من الأعلى للأقل، والعدد والإجمالي على العملاء بس", () => {
    const report = receivablesReport({
      customers: [party("a", "أحمد"), party("b", "بدر"), party("c", "كريم")],
      invoices: [inv("i1", "a", 300), inv("i2", "b", 900), inv("i3", "c", 0)],
      payments: [],
    });
    expect(report.owing.map((r) => r.name)).toEqual(["بدر", "أحمد"]);
    expect(report.count).toBe(2);
    expect(report.total).toBe(1200);
  });

  it("الحسابات الداخلية بتتقري لوحدها ومش داخلة في الإجمالي", () => {
    const report = receivablesReport({
      customers: [party("a", "أحمد"), party("m", "المحفظة")],
      invoices: [inv("i1", "a", 100), inv("i2", "m", 5000)],
      payments: [],
    });
    expect(report.owing.map((r) => r.name)).toEqual(["أحمد"]);
    expect(report.internal.map((r) => r.name)).toEqual(["المحفظة"]);
    expect(report.total).toBe(100);
  });

  it("اللي عليه صفر مش في القايمة", () => {
    const report = receivablesReport({
      customers: [party("a", "أحمد")],
      invoices: [inv("i1", "a", 500, 500)],
      payments: [],
    });
    expect(report.owing).toHaveLength(0);
    expect(report.total).toBe(0);
  });
});
