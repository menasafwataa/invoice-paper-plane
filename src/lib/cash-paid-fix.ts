import { paidOnInvoice } from "./accounting";
import type { Invoice, Party } from "./types";

/**
 * **فاتورة نقدي مسجّلة بـ`paid_amount = 0`** (عيب #١ من مراجعة المدفوعات، ٢٢ ديسمبر ٢٠٢٦).
 *
 * `save_invoice` بيكتب `v_paid := total` للنقدي، فالمسار العادي مستحيل ينتجها. اللي بيكتبها:
 * الاستيراد من البرنامج القديم والاسترجاع. النتيجة إن نفس الفاتورة بتتحسب **مستحقة كاملة** في
 * الرصيد والكشف، و**محصّلة كاملة** في التقارير (`buildReport` بياخد `paid_amount || total`).
 *
 * الشاشة دي بتعرض الفرق **قبل** أي تصحيح: لكل عميل، الرصيد زي ما هو دلوقتي، والرصيد بعد توحيد
 * القاعدة، والفرق. مفيش أي كتابة هنا — القرار لمينا.
 */

/**
 * **القاعدة من مكان واحد** (٢٥ ديسمبر ٢٠٢٦): كانت نسخة تالتة من `paidOnInvoice` — والنسخ بتختلف.
 * الفاتورة الجديدة (`payment_recorded`) المدفوع فيها هو `paid_amount` بالحرف، والقديمة على قاعدة
 * «النقدي مدفوع بالكامل». الشاشة دي بتقارن قبل/بعد، فلازم تقرا نفس قاعدة البرنامج.
 */
export const paidOf = (inv: Pick<Invoice, "invoice_type" | "total" | "paid_amount"> & { payment_recorded?: boolean | null }): number =>
  paidOnInvoice(inv);

/** أثر الفاتورة على رصيد الطرف، بنفس قاعدة `invoiceEffect` وبقاعدة الدفع الموحّدة. */
const effect = (inv: Invoice, paid: (i: Invoice) => number): { side: "customer" | "supplier"; amount: number } | null => {
  const total = Number(inv.total) || 0;
  if (inv.invoice_type === "credit_sale" || inv.invoice_type === "cash_sale") return { side: "customer", amount: total - paid(inv) };
  if (inv.invoice_type === "purchase") return { side: "supplier", amount: total - paid(inv) };
  if (inv.invoice_type === "sale_return") return { side: "customer", amount: Number(inv.refund_cash) ? 0 : total };
  if (inv.invoice_type === "purchase_return") return { side: "supplier", amount: Number(inv.refund_cash) ? 0 : total };
  return null;
};

export interface CashPaidFixRow {
  partyId: string;
  partyName: string;
  /** الرصيد اللي الشاشة بتعرضه دلوقتي (قبل التصحيح). */
  before: number;
  /** الرصيد بعد ما النقدي المدفوع صفر يتحسب مدفوع. */
  after: number;
  /** الفرق (سالب = العميل كان مدين بأكتر من الحقيقة). */
  delta: number;
  /** عدد الفواتير اللي اتغيّر حسابها. */
  invoices: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * الفواتير المتأثرة بس: نقدي، `paid_amount = 0`، ومش مرتجع.
 */
export function affectedCashInvoices(invoices: Invoice[]): Invoice[] {
  return invoices.filter(
    (inv) => inv.invoice_type === "cash_sale" && !(Number(inv.paid_amount) > 0) && Number(inv.total) > 0,
  );
}

/**
 * المقارنة لكل عميل متأثر. `parties` بتدّي الاسم والرصيد الافتتاحي زي ما الشاشات بتعمله.
 */
export function cashPaidFixPlan(invoices: Invoice[], parties: Party[]): CashPaidFixRow[] {
  const affected = new Set(affectedCashInvoices(invoices).map((i) => i.id));
  if (affected.size === 0) return [];
  const currentPaid = (i: Invoice) => Number(i.paid_amount) || 0;
  const byParty = new Map<string, { before: number; after: number; invoices: number }>();
  for (const inv of invoices) {
    const e0 = effect(inv, currentPaid);
    const e1 = effect(inv, paidOf);
    if (!e0 || !e1) continue;
    const at = byParty.get(inv.party_id ?? "") ?? { before: 0, after: 0, invoices: 0 };
    at.before += e0.amount;
    at.after += e1.amount;
    if (affected.has(inv.id)) at.invoices += 1;
    byParty.set(inv.party_id ?? "", at);
  }
  const names = new Map(parties.map((p) => [p.id, p.name] as const));
  const rows: CashPaidFixRow[] = [];
  for (const [partyId, at] of byParty) {
    if (!at.invoices) continue;
    const delta = round2(at.after - at.before);
    if (!delta) continue;
    rows.push({ partyId, partyName: names.get(partyId) ?? "", before: round2(at.before), after: round2(at.after), delta, invoices: at.invoices });
  }
  return rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

/** ملخّص السطر اللي فوق القايمة. */
export function cashPaidFixTotals(rows: CashPaidFixRow[]): { parties: number; invoices: number; total: number; biggest: number } {
  return {
    parties: rows.length,
    invoices: rows.reduce((n, r) => n + r.invoices, 0),
    total: round2(rows.reduce((s, r) => s + r.delta, 0)),
    biggest: rows.length ? Math.abs(rows[0]?.delta ?? 0) : 0,
  };
}
