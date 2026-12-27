import { describe, expect, it } from "vitest";
import { paperPaymentsFor } from "./paper-account";
import { invoiceBalance } from "./accounting";
import type { Invoice, Payment } from "./types";

/**
 * **الحساب السابق المطبوع على فاتورة جديدة لمحمود فؤاد** (٢٧ ديسمبر ٢٠٢٦، فاتورة 16720).
 *
 * الورق كان بياخد قايمة الشركة بس (`[...payments, ...devicePayments]`) وقايمة سندات الطرف
 * (`partyPaymentsQuery`) كانت متجاهلة (`void savedPays`). القايمة المبتورة كانت بتسقّط سند ٥٫٠٠،
 * والحساب السابق المطبوع يطلع ٧٨٠٫٠٢ بدل ٧٧٥٫٠٢ — ورقم مطبوع راح للعميل.
 *
 * الأرقام من نسخة مينا الاحتياطية (sales-backup-2026-12-27T07-00-40):
 * ١٢٤ فاتورة · آجل ٢٥٧٬٨٢٦٫٨٧ · مدفوع مع الآجل ٢٣٩٬١١٧٫١١ · ٥٧ سند بإجمالي ١٧٬٩٣٤٫٧٤
 * (منهم سندان بـ٥٫٠٠: S-14684 و S-15543) · افتتاحي ٠.
 */
const PARTY = "7d5c241e-4f05-5ad3-a284-8fd98f634846";

const voucher = (id: string, amount: number): Payment =>
  ({ id, party_id: PARTY, party_type: "customer", amount, direction: "in", created_at: "2026-04-13T22:00:00+00:00" }) as unknown as Payment;

/** الـ٥٧ سند: ٥٥ منهم ٣٢٥٫٢١ بالمتوسط + السندين ٥٫٠٠، والمجموع بالحرف ١٧٬٩٣٤٫٧٤ */
const allVouchers = (): Payment[] => {
  const rest = 17_934.74 - 5 - 5;
  const rows: Payment[] = [voucher("S-14684", 5), voucher("S-15543", 5)];
  // ٥٥ سند: ٥٤ بـ٣٢٥٫٢١ والباقي لتكملة المجموع بالحرف
  const each = 325.21;
  for (let i = 0; i < 54; i += 1) rows.push(voucher(`S-${1000 + i}`, each));
  rows.push(voucher("S-1999", Number((rest - each * 54).toFixed(2))));
  return rows;
};

const creditInvoice = (): Invoice =>
  ({
    id: "inv-16720",
    party_id: PARTY,
    invoice_type: "credit_sale",
    total: 1_585.02,
    paid_amount: 0,
    created_at: "2026-12-27T10:00:00+00:00",
  }) as unknown as Invoice;

describe("الحساب السابق المطبوع: اتحاد سندات الطرف مع قايمة الشركة", () => {
  it("الـ٥٧ سند مجموعهم ١٧٬٩٣٤٫٧٤ بالحرف", () => {
    const total = allVouchers().reduce((s, p) => s + Number(p.amount), 0);
    expect(Number(total.toFixed(2))).toBe(17_934.74);
  });

  it("قايمة شركة ناقصة سند ٥٫٠٠ بتطلع الحساب السابق ٧٨٠٫٠٢ (العيب)", () => {
    const party = allVouchers();
    const company = party.filter((p) => p.id !== "S-15543"); // الصف اللي سقط
    const invoices: Invoice[] = [{ ...creditInvoice(), id: "his-history", created_at: "2026-12-20T10:00:00+00:00", total: 257_826.87, paid_amount: 239_117.11 } as Invoice];
    const wrong = invoiceBalance(creditInvoice(), 0, invoices, company, "customer");
    expect(Number(wrong.previous.toFixed(2))).toBe(780.02);
    // الفرق بين القايمة المبتورة والكاملة = ٥٫٠٠ بالحرف
    const right = invoiceBalance(creditInvoice(), 0, invoices, party, "customer");
    expect(Number((wrong.previous - right.previous).toFixed(2))).toBe(5);
  });

  it("الاتحاد بيرجّع الـ٥٧ سند، والحساب السابق يطلع ٧٧٥٫٠٢", () => {
    const party = allVouchers();
    const company = party.filter((p) => p.id !== "S-15543");
    const merged = paperPaymentsFor(party, company, true);
    expect(merged).not.toBeNull();
    expect(merged!.length).toBe(57);
    const invoices: Invoice[] = [{ ...creditInvoice(), id: "his-history", created_at: "2026-12-20T10:00:00+00:00", total: 257_826.87, paid_amount: 239_117.11 } as Invoice];
    // الفاتورة نفسها: ١٬٥٨٥٫٠٢ ومدفوعة صفر ⇒ «الحساب السابق» = ٧٧٥٫٠٢
    const bal = invoiceBalance(creditInvoice(), 0, invoices, merged!, "customer");
    expect(Number(bal.previous.toFixed(2))).toBe(775.02);
  });

  it("مفيش أي مصدر سندات ⇒ null («مش عارف»)، مش صفر", () => {
    expect(paperPaymentsFor(undefined, undefined, true)).toBeNull();
  });
});
