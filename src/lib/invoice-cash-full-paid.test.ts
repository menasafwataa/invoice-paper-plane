import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { InvoiceBalance } from "./accounting";
import { balanceAfterEdit, paidAmountOnSave } from "./invoice-edit-save";
import { accountLines } from "./share";
import type { Invoice } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number | string | null | undefined) =>
  (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
const noSide = () => "";

const storedCash = { invoice_type: "cash_sale", total: 1275, paid_amount: 1275 };
const storedCredit = { invoice_type: "credit_sale", total: 1275, paid_amount: 500 };

/** Mena's case, 14 December 2026: a نقدي invoice of 1,275, an item of 105 added on an edit. */
const paidCashAfterAddedItem = () =>
  paidAmountOnSave({ isReturn: false, editing: storedCash, paidNow: 1380, kind: "cash", total: 1380 });

describe("فاتورة نقدي بعد إضافة صنف: مدفوعة بالكامل", () => {
  it("المدفوع المحفوظ = الإجمالي الجديد، مش المدفوع القديم", () => {
    expect(paidCashAfterAddedItem()).toBe(1380);
  });

  it("الباقي صفر، والحساب الحالي ما اتغيّرش", () => {
    const paid = paidCashAfterAddedItem();
    expect(round2(1380 - paid)).toBe(0);
    expect(balanceAfterEdit({ balance: 0, stored: storedCash, next: { isReturn: false, total: 1380, paid } })).toBe(0);
  });

  it("الورق بيقول نفس الأرقام: المدفوع = الإجمالي، والحساب الحالي = ٠", () => {
    const invoice = {
      id: "inv-1",
      invoice_type: "cash_sale",
      party_id: "cust-1",
      party_name: "عميل",
      subtotal: 1380,
      discount: 0,
      total: 1380,
      paid_amount: paidCashAfterAddedItem(),
    } as unknown as Invoice;
    const bal = { previous: 0, effect: 0, remaining: 0, current: 0, extra: 0 } as unknown as InvoiceBalance;
    const byLabel = new Map(accountLines(invoice, bal, money, noSide).map((row) => [row.label, row.value]));
    expect(byLabel.get("إجمالي الفاتورة")).toBe("1,380");
    expect(byLabel.get("المدفوع")).toBe("1,380");
    expect(byLabel.get("الحساب الحالي")).toBe("0");
  });

  it("مدفوع أعلى من الإجمالي قبل التعديل يفضل زي ما هو (فلوس اتحركت)", () => {
    const overpaid = { invoice_type: "cash_sale", total: 1500, paid_amount: 1500 };
    expect(paidAmountOnSave({ isReturn: false, editing: overpaid, paidNow: 1380, kind: "cash", total: 1380 })).toBe(1500);
  });
});

describe("فاتورة آجل بعد إضافة صنف: المدفوع ما يتغيّرش", () => {
  it("المدفوع يفضل ٥٠٠، والباقي يزيد بقيمة الصنف", () => {
    const paid = paidAmountOnSave({ isReturn: false, editing: storedCredit, paidNow: 1380, kind: "credit", total: 1380 });
    expect(paid).toBe(500);
    expect(round2(1380 - paid)).toBe(880);
    expect(balanceAfterEdit({ balance: 0, stored: storedCredit, next: { isReturn: false, total: 1380, paid } })).toBe(105);
  });
});

describe("شاشة التعديل بتعرض الرقم اللي هيتحفظ", () => {
  it("«الباقي» على الشاشة بيتحسب من paidToSave، مش من الإجمالي في وضع النقدي", () => {
    const source = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");
    const line = source.split("\n").find((l) => l.includes("const remainingNow ="));
    expect(line).toBeTruthy();
    expect(line).toContain("paidToSave");
    expect(line).not.toContain("paidNow");
  });
});
