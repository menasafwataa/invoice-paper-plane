/**
 * أداء المناديب — تقرير لكل مندوب على الفترة اللي على الشاشة، محسوب من مستندات الجهاز.
 *
 * اللي مينا طلبه (١٨ ديسمبر): مبيعاته · تحصيله · عدد عملائه · متوسط الفاتورة · نسبة التحصيل.
 *
 * - **المبيعات**: مجموع فواتير البيع (نقدي + آجل) للي عملها هو، والمرتجعات بتتخصم في «الصافي».
 * - **التحصيل**: اللي دخل خزنة الشركة بسببه — المدفوع على فواتيره (ناقص المرتجع) زائد سندات
 *   تحصيل العملاء اللي عملها، والسند المعاكس بيتخصم.
 * - **عدد العملاء**: عملاء مختلفين اتعملهم فواتير بيع (مش عدد الفواتير).
 * - **متوسط الفاتورة**: الصافي ÷ عدد فواتير البيع.
 * - **نسبة التحصيل**: اللي حصّله ÷ الصافي. فاتورة آجل مدفوعة جزئياً بتنزّل النسبة، وده المقصود:
 *   الرقم بيقول «من اللي بعته، قد إيه دخل خزنة».
 *
 * كل الدوال نقيّة: صفوف محفوظة على الجهاز داخلة، أرقام خارجة. مفيش سيرفر في الطريق.
 */

import { buildReport } from "./accounting";
import { cairoDay } from "./cairo-time";
import { invoiceCash, paymentCash } from "./rep-settlement";
import type { Invoice, Payment } from "./types";

type InvoiceLike = Pick<Invoice, "invoice_type" | "total" | "paid_amount" | "created_at"> & {
  created_by?: string | null;
  party_id?: string | null;
  /** A return points at its original: a return on a credit sale never touches the till. */
  id?: string;
  ref_invoice_id?: string | null;
};
type PaymentLike = Pick<Payment, "party_type" | "amount" | "created_at"> & {
  created_by?: string | null;
  direction?: Payment["direction"];
};

export interface PerformanceInput {
  memberIds: string[];
  invoices: InvoiceLike[];
  payments: PaymentLike[];
  /** أول يوم (YYYY-MM-DD بتوقيت القاهرة)، أو null/مسكوت = من الأول. */
  fromDay?: string | null;
  /** آخر يوم (YYYY-MM-DD بتوقيت القاهرة)، أو null/مسكوت = لآخر يوم. */
  toDay?: string | null;
}

export interface RepPerformance {
  memberId: string;
  /** فواتير البيع (نقدي + آجل) بقيمتها الكاملة. */
  sales: number;
  /** المرتجعات اللي عملها. */
  returns: number;
  /** المبيعات ناقص المرتجعات. */
  netSales: number;
  /** عدد فواتير البيع. */
  invoiceCount: number;
  /** الصافي ÷ عدد الفواتير (0 لما مفيش فواتير). */
  avgInvoice: number;
  /** اللي حصّله: مدفوع على فواتيره + سندات التحصيل، ناقص المرتجعات والسندات المعاكسة. */
  collected: number;
  /** نسبة التحصيل 0..1، وnull لما مفيش مبيعات في الفترة (النسبة على صفر مش معنى). */
  collectionRate: number | null;
  /** عدد العملاء المختلفين اللي اتعملهم فواتير بيع. */
  customers: number;
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

/** هل اليوم داخل الفترة؟ اليوم بتوقيت القاهرة، زي كل شاشة تانية. */
function inWindow(iso: string, from?: string | null, to?: string | null): boolean {
  if (!from && !to) return true;
  const day = cairoDay(iso);
  if (!day) return false;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

/** أداء كل مندوب في الفترة: صف واحد لكل عضو مطلوب، بالترتيب. */
export function repPerformance(input: PerformanceInput): RepPerformance[] {
  const byMember = new Map<string, RepPerformance & { partyIds: Set<string> }>();
  const row = (id: string) => {
    let r = byMember.get(id);
    if (!r) {
      r = {
        memberId: id,
        sales: 0,
        returns: 0,
        netSales: 0,
        invoiceCount: 0,
        avgInvoice: 0,
        collected: 0,
        collectionRate: null,
        customers: 0,
        partyIds: new Set<string>(),
      };
      byMember.set(id, r);
    }
    return r;
  };
  for (const id of input.memberIds) row(id);

  // الأصل بتاع كل مرتجع: مرتجع على آجلة مابيلمسش الكاش (نفس قاعدة العهدة و member_cash).
  const byId = new Map<string, (typeof input.invoices)[number]>();
  for (const inv of input.invoices) {
    const id = (inv as { id?: string }).id;
    if (id) byId.set(id, inv);
  }
  for (const inv of input.invoices) {
    if (!inv.created_by) continue;
    if (!inWindow(inv.created_at, input.fromDay, input.toDay)) continue;
    const r = row(inv.created_by);
    if (inv.invoice_type === "cash_sale" || inv.invoice_type === "credit_sale") {
      r.sales += Number(inv.total) || 0;
      r.invoiceCount += 1;
      if (inv.party_id) r.partyIds.add(inv.party_id);
    } else if (inv.invoice_type === "sale_return") {
      r.returns += Number(inv.total) || 0;
    }
  }
  for (const id of input.memberIds) {
    const mine = input.invoices.filter((inv) => inv.created_by === id && inWindow(inv.created_at, input.fromDay, input.toDay));
    const myPayments = input.payments.filter((p) => p.created_by === id && inWindow(p.created_at, input.fromDay, input.toDay));
    const report = buildReport(mine as Invoice[], [], [], "all", new Date(), myPayments as Payment[]);
    const r = row(id);
    r.sales = report.sales;
    r.returns = report.returns;
    r.collected = report.cashIn;
  }

  const out = input.memberIds.map((id) => byMember.get(id)!);
  return out.map((r) => ({
    memberId: r.memberId,
    sales: round2(r.sales),
    returns: round2(r.returns),
    netSales: round2(r.sales - r.returns),
    invoiceCount: r.invoiceCount,
    /**
     * **البسط والمقام من نفس الفواتير**: مجموع فواتير البيع اللي في الفترة ÷ عددها.
     *
     * كان (المبيعات − المرتجعات) ÷ عدد الفواتير: المرتجع اللي بيخص فاتورة قديمة كان بينقص
     * البسط، والمقام بيعد فواتير الفترة بس — فمتوسط الفاتورة بيطلع أقل من قيمتها الحقيقية
     * (مراجعة ١٩ ديسمبر ٢٠٢٦). صافي البيع بعد المرتجعات ليه رقمه لوحده (`netSales`).
     */
    avgInvoice: r.invoiceCount > 0 ? round2(r.sales / r.invoiceCount) : 0,
    collected: round2(r.collected),
    /**
     * نسبة على مبيعات صفر مش رقم، ومفيش رقم بيطلع «0٪» كأنه فشل.
     *
     * **ما فيش قصّ عند ١٠٠٪**: مندوب حصّل ١٢٠٠ من ١٠٠٠ كان بيطلع «١٠٠٪»، والفرق اللي حصّله فعلًا
     * كان بيختفي — والرقم ده بيتطبع على ورق أداء المناديب (مراجعة ١٩ ديسمبر ٢٠٢٦). النسبة فوق
     * المية ليها معنى: تحصيل رصيد قديم أو سداد قبل البيع.
     */
    collectionRate: r.sales - r.returns > 0 ? Math.max(0, r.collected / (r.sales - r.returns)) : null,
    customers: r.partyIds.size,
  }));
}

/** أفضل مندوب بالصافي، أو null لو مفيش مبيعات في الفترة. */
export function topPerformer(rows: RepPerformance[]): RepPerformance | null {
  let best: RepPerformance | null = null;
  for (const r of rows) if (r.netSales > 0 && (!best || r.netSales > best.netSales)) best = r;
  return best;
}

/** النسبة زي ما بتتكتب: «٧٨٪» أو «—» لما مفيش مبيعات. */
export function rateText(rate: number | null): string {
  if (rate === null) return "—";
  return `${Math.round(rate * 100)}٪`;
}
