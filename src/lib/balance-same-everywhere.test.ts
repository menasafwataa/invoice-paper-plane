import { describe, expect, it } from "vitest";
import { deviceBalancesFor } from "./party-balances";
import { invoiceBalance, statementRows } from "./accounting";

/**
 * **رقم واحد للحساب السابق في كل شاشة** (٢٩ ديسمبر ٧٠٧٢، عيب الفقي نجع الحرية).
 *
 * المقاس على كشفه: ٢٬٨٤٦ قبل فاتورة النهاردة، وشاشة الفاتورة قالت ٢٬٤٢٥ — الفرق ٤٢١ = سند قبض
 * S-66315 (٧ سبتمبر ٧٠٧٢) `invoice_id = null` و`direction = in` و`notes = «سداد زيادة مع فاتورة
 * ق-59593»`. السند مربوطش بفاتورة، فهو بيدخل الحساب كحركة مستقلة.
 *
 * الاختبار بيقفل الباب: نفس المستندات ⇒ نفس الرقم من **الأربع دوال** اللي الشاشات بتستخدمها.
 */
const party = { id: "p1", name: "الفقي نجع الحرية", party_type: "customer", opening_balance: 0 } as never;
const inv = (over: Record<string, unknown>) =>
  ({
    id: "i1",
    party_id: "p1",
    invoice_type: "credit_sale",
    number: "ق-59593",
    total: 2579,
    paid_amount: 0,
    payment_recorded: true,
    created_at: "2026-08-01T10:00:00.000Z",
    ...over,
  }) as never;
const pay = (over: Record<string, unknown>) =>
  ({
    id: "v1",
    party_id: "p1",
    party_type: "customer",
    direction: "in",
    amount: 421,
    invoice_id: null,
    notes: "سداد زيادة مع فاتورة ق-59593",
    created_at: "2026-09-06T21:00:00.000Z",
    ...over,
  }) as never;

describe("الحساب السابق: كل الشاشات رقم واحد", () => {
  const invoices = [inv({}), inv({ id: "i2", number: "L-CR-66741", total: 400, created_at: "2026-12-29T10:00:00.000Z" })];
  const payments = [pay({}), pay({ id: "v2", amount: 2579, invoice_id: "i1", created_at: "2026-08-01T10:00:00.000Z" })];

  it("invoiceBalance.previous = رصيد الكشف قبل الفاتورة = deviceBalancesFor", () => {
    const bal = invoiceBalance(invoices[1] as never, 0, invoices as never, payments as never, "customer");
    const rows = statementRows("p1", 0, invoices as never, payments as never, "customer");
    const idx = rows.findIndex((r) => r.invoiceId === "i2");
    const beforeFresh = idx > 0 ? (rows[idx - 1]?.balance ?? 0) : 0;
    const map = deviceBalancesFor([party], invoices as never, payments as never);
    console.log("previous:", bal.previous, "| statement before fresh:", beforeFresh, "| map:", map.get("customer:p1"));
    // الحساب السابق في الفاتورة = الرصيد اللي قبلها في الكشف
    expect(bal.previous).toBe(beforeFresh);
    // ورصيد الطرف المخزّن (اللي القايمة والشاشة بيقروا منه) = ختام الكشف
    expect(map.get("customer:p1")).toBe(rows[rows.length - 1]?.balance);
  });

  it("السند غير المربوط بفاتورة داخل في الحساب السابق", () => {
    const withVoucher = invoiceBalance(invoices[1] as never, 0, invoices as never, payments as never, "customer");
    const withoutVoucher = invoiceBalance(invoices[1] as never, 0, invoices as never, [pay({ id: "v2", amount: 2579, invoice_id: "i1" })] as never, "customer");
    expect(withVoucher.previous).toBe(withoutVoucher.previous - 421);
  });
});
