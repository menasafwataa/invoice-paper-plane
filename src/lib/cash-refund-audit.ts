import { returnCredit, voucherEffect } from "./accounting";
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
    /**
     * **«الصح» من اتجاه السند الفعلي، مش من معادلة ثابتة** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع:
     * عميل رصيده صفر صح — فاتورة +٤٥٠ · مدفوع −٤٥٠ · مرتجع −١٠٠ · ردّ كاش +١٠٠ — والشاشة كانت
     * تقول «الصح −٢٠٠ · الفرق −٢٠٠»).
     *
     * المعادلة القديمة كانت `today − 2 × cash` على افتراض إن سند الصرف اتكتب بإشارة غلط. لو السند
     * مكتوب **صح** (اتجاهه بيخصم من الرصيد)، الرقم الحالي صح والفرق صفر — والمعادلة كانت بتخترع
     * عجز ٢٠٠ في الفلوس. دلوقتي بنقرا أثر السند الحقيقي بـ`voucherEffect`: لو بيخصم ⇒ مفيش فرق؛
     * لو بيزوّد (الإشارة المقلوبة) ⇒ الفرق = ٢ × الكاش؛ ولو مفيش سند مربوط بالمرتجع ⇒ **مفيش رقم
     * مخترع**: الصف بيتشال والشاشة ما بتقولش عجز مش عارفاه.
     */
    const related = partyPayments.filter(
      (p) =>
        p &&
        Math.abs(Math.abs(Number(p.amount) || 0) - cash) < 0.005 &&
        (p.invoice_id === ret.id || (ret.ref_invoice_id ? p.invoice_id === ret.ref_invoice_id : false)),
    );
    if (related.length === 0) continue;
    const voucherTotal = related.reduce(
      (sum, p) => sum + voucherEffect(p.party_type ?? "customer", p.direction, Number(p.amount) || 0),
      0,
    );
    // السند الصح بيخصم من الرصيد (أثره سالب). أثر موجب = الإشارة مقلوبة ⇒ التصحيح ناقص ٢×الكاش.
    const flipped = voucherTotal > 0;
    const correct = Math.round((flipped ? today - 2 * cash : today) * 100) / 100;
    if (Math.round((correct - today) * 100) / 100 === 0) continue;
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
