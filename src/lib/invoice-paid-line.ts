import { paidOnInvoice } from "./accounting";
import { round2 } from "./format";

/**
 * **«المدفوع» على أي شاشة = اللي الحساب بيعدّه مدفوع، مش الحقل الخام** (٣٠ ديسمبر ٢٠٢٦).
 *
 * كارت «البنود مش على الموبايل» في شاشة الفاتورة كان بيطبع `paid_amount` لوحده، وجنبه «الباقي»
 * من `invoiceRemaining` (اللي بتمشي على قاعدة «النقدي مدفوع بالكامل»). فبيع نقدي قديم بـ
 * `paid_amount = 0` كان بيقول «الإجمالي ٥٠٠ · المدفوع ٠ · الباقي ٠» — رقمين في سطرين متتاليين
 * مش بيكملوا بعض، على الشاشة اللي بيفتحها صاحب المحل لما النت وحش.
 *
 * القاعدة: المدفوع = `paidOnInvoice` (نفس مصدر الرصيد والورق)، والمرتجع مالهوش مدفوع زي شاشة
 * الفاتورة نفسها.
 */
export function invoicePaidLine(inv: {
  invoice_type?: string | null;
  total?: number | string | null;
  paid_amount?: number | string | null;
  payment_recorded?: boolean | null;
}): number {
  if (inv.invoice_type === "sale_return" || inv.invoice_type === "purchase_return") return 0;
  return round2(paidOnInvoice(inv));
}
