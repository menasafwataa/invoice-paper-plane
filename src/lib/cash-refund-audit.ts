import { returnCredit } from "./accounting";
import { devicePartyBalances } from "./party-balances";
import type { Invoice, Party, Payment } from "./types";

/**
 * **مرتجعات كاش مشكوك فيها** (٢٢ ديسمبر ٢٠٢٦) — تشخيص، قراءة بس.
 *
 * المرتجع الكاش المربوط بأصل بيتكتب معاه سند صرف `amount = -refund` بدون `direction`، فالـtrigger
 * بيحطها `'in'` للعميل، و`balance_effect` بيطلع `+refund` — يعني الكاش **بيزوّد** مديونية العميل بدل
 * ما ينقصها، في حين إن سطر المرتجع نفسه بيخصم `total − refund_cash` (صفر لو الكاش = الإجمالي).
 *
 * الدالة دي بتطلّع الحالات المشكوك فيها بأرقامها: اللي البرنامج بيحسبه دلوقتي، واللي هيبقى لو الكاش
 * اتحسب مرة واحدة. مفيش أي كتابة.
 */
export interface CashRefundCase {
  partyId: string;
  partyName: string;
  invoiceNumber: string | null;
  returnNumber: string | null;
  cash: number;
  today: number;
  correct: number;
  diff: number;
}

export function cashRefundCases(input: {
  invoices: Invoice[];
  payments: Payment[];
  customers: Party[];
}): { rows: CashRefundCase[]; totalDiff: number } {
  const returns = (input.invoices ?? []).filter(
    (i) => i && i.invoice_type === "sale_return" && i.refund_kind === "cash" && (Number(i.refund_cash) || 0) > 0,
  );
  const rows: CashRefundCase[] = [];
  for (const ret of returns) {
    const partyId = ret.party_id;
    if (!partyId) continue;
    const party = input.customers.find((p) => p.id === partyId);
    const partyInvoices = (input.invoices ?? []).filter((i) => i?.party_id === partyId);
    const partyPayments = (input.payments ?? []).filter((p) => p?.party_id === partyId);
    const cash = Number(ret.refund_cash) || 0;
    const today =
      devicePartyBalances({
        customers: party ? [party] : [],
        suppliers: [],
        invoices: partyInvoices,
        payments: partyPayments,
      }).get(`customer:${partyId}`) ?? 0;
    // «الصح»: الكاش بيتحسب مرة واحدة. السند اللي اتكتب بإشارة غلط بيضيف `cash` مرتين (مرة كسند،
    // ومرة لأنه خصم الكاش من سطر المرتجع)، فالتصحيح = الرقم الحالي ناقص `2 × cash`.
    const correct = Math.round((today - 2 * cash) * 100) / 100;
    rows.push({
      partyId,
      partyName: String(party?.name ?? ret.party_name ?? partyId),
      invoiceNumber: ret.ref_invoice_id ? String(input.invoices.find((i) => i.id === ret.ref_invoice_id)?.number ?? "") || null : null,
      returnNumber: ret.number ? String(ret.number) : null,
      cash,
      today,
      correct,
      diff: Math.round((correct - today) * 100) / 100,
    });
  }
  rows.sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  return { rows, totalDiff: Math.round(rows.reduce((s, r) => s + r.diff, 0) * 100) / 100 };
}

/** للاختبار: نفس أثر المرتجع اللي الكشف بيستخدمه، عشان يبان إن السند هو اللي بيقلب الإشارة. */
export { returnCredit };
