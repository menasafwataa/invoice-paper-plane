import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { linkedPaidToInvoice, remainingOf } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **«الباقي» في حوار «دفع» = الباقي اللي في القايمة والشاشة** (٢٩ ديسمبر ٢٠٢٦).
 *
 * فاتورة آجلة ١٠٠٠ عليها سند قبض مربوط ٤٠٠: `paid_amount` بيفضل صفر (الربط في عمود السند)، فالحوار
 * كان بيعرض «الباقي ١٠٠٠» — وقايمة الفواتير وشاشة الفاتورة بيعرضوا **٦٠٠** (بعد خصم السند المربوط،
 * عيب ١٢ في ١٨ ديسمبر). رقمين لنفس الفاتورة، واللي بيقرا ١٠٠٠ بيحصّل ٤٠٠ زيادة.
 */
const invoice = {
  id: "inv-1",
  invoice_type: "credit_sale",
  total: 1000,
  paid_amount: 0,
  payment_recorded: true,
} as unknown as Invoice;

const voucher = {
  id: "p-1",
  party_type: "customer",
  direction: "in",
  amount: 400,
  invoice_id: "inv-1",
} as unknown as Payment;

const screen = readFileSync(resolve(process.cwd(), "src/routes/_authenticated/new-invoice.tsx"), "utf8");

describe("الباقي على فاتورة عليها سند مربوط", () => {
  it("الحساب: ١٠٠٠ − ٠ − ٤٠٠ = ٦٠٠ (نفس قاعدة القايمة)", () => {
    const linked = linkedPaidToInvoice("inv-1", [voucher], "customer");
    expect(linked).toBe(400);
    const remaining = Math.max(Math.round((remainingOf(invoice) - linked) * 100) / 100, 0);
    expect(remaining).toBe(600);
    // والطريقة القديمة (بلا خصم) هي الرقم الغلط.
    expect(remainingOf(invoice)).toBe(1000);
  });

  it("الشاشة بتحسب السند المربوط مرة واحدة وبتستخدمه في الزرار وفي «الباقي»", () => {
    expect(screen).toMatch(/const linkedPaidOnEditing = editing\?\.id\s*\n\s*\?\s*linkedPaidToInvoice\(editing\.id, payments, isPurchase \? "supplier" : "customer"\)/);
    expect(screen).toContain("collectibleOnEdit(editing ?? null, linkedPaidOnEditing)");
    // «الباقي» = المتبقي − (السند المربوط + نصيب السندات غير المربوطة)، والتوزيع من نفس دالة المكتبة.
    expect(screen).toMatch(/remainingOf\(\{ total, paid_amount: paidToSave \}\) - round2\(linkedPaidOnEditing \+ editFifoShare\)/);
  });

  it("الطريقة القديمة ما رجعتش", () => {
    expect(screen).not.toContain("const remainingNow = isReturnType ? 0 : remainingOf({ total, paid_amount: paidToSave });");
    expect(screen).not.toContain("collectibleOnEdit(editing ?? null, editing?.id ? linkedPaidToInvoice(editing.id, payments) : 0)");
  });
});
