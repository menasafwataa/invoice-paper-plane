import { t } from "./i18n";
import { formatDate } from "./format";

/**
 * **سند الصرف اللي بيتكتب مع المرتجع الكاش** (٣٠ ديسمبر ٢٠٢٦، قرار مينا).
 *
 * `save_invoice_once` بيكتب مع المرتجع الكاش صف في `payments` بمبلغ سالب وملاحظة
 * «إرجاع كاش مرتجع <رقم المرتجع>»، **ومش بيربطه بالفاتورة** (`invoice_id` فاضي). فحذف المرتجع
 * مش بيمسحه (لا على السيرفر ولا على الجهاز)، والكاش اللي خرج فعلًا بيفضل في التحصيلات.
 *
 * القرار: **السند يفضل** — «مفيش خروج فلوس يتمسح بصمت»، لأن مسحه بيخلي الخزنة تظهر فلوس مش
 * موجودة. اللي بيتعمل حاجتين: الحوار يقول الرقم والتاريخ قبل الحذف، والسند يتعلّم إن مستنده
 * اتمسح عشان يبان إنه يتيم في التحصيلات.
 */
export const ORPHAN_VOUCHER_MARK = "مستنده اتمسح";

export type RefundVoucher = { id: string; amount: number; date: string | null; count?: number };

/** سندات الصرف بتاعة المستند ومرتجعاته مجمّعة في سطر واحد (مبلغ واحد وتاريخ واحد، وعدد لو أكتر من واحد). */
export function refundVoucherSummary(list: readonly RefundVoucher[]): RefundVoucher | null {
  if (!list.length) return null;
  const amount = Math.round(list.reduce((sum, v) => sum + (Number(v.amount) || 0), 0) * 100) / 100;
  const first = list[0];
  if (!first) return null;
  return { id: first.id, amount, date: first.date, count: list.length };
}

/** بندوّر على سند الصرف بتاع المرتجع بملاحظته (فيها رقم المرتجع)، مش بربط مش موجود. */
export function refundVoucherOf(
  invoice: { number?: string | null; invoice_type?: string | null },
  payments: readonly { id: string; amount?: number | string | null; notes?: string | null; created_at?: string | null }[],
): RefundVoucher | null {
  if (invoice.invoice_type !== "sale_return" && invoice.invoice_type !== "purchase_return") return null;
  const number = (invoice.number ?? "").trim();
  if (!number) return null;
  for (const p of payments) {
    const notes = p.notes ?? "";
    if (!notes.includes("إرجاع كاش مرتجع")) continue;
    if (!notes.includes(number)) continue;
    return { id: p.id, amount: Math.abs(Number(p.amount) || 0), date: p.created_at ?? null };
  }
  return null;
}

/** الملاحظة بعد ما نعلّمها؛ العلامة بتتكتب مرة واحدة مهما اتنادت. */
export function orphanNote(notes: string | null | undefined): string {
  const base = (notes ?? "").trim();
  if (base.includes(ORPHAN_VOUCHER_MARK)) return base;
  return base ? `${base} — ${ORPHAN_VOUCHER_MARK}` : ORPHAN_VOUCHER_MARK;
}

/** السطر اللي بيتقال في الحوار عن سند الصرف اللي هيفضل. */
export function refundVoucherLine(
  voucher: RefundVoucher | null | undefined,
  money: (n: number) => string,
): string {
  if (!voucher || voucher.amount <= 0) return "";
  const day = voucher.date ? formatDate(voucher.date) : "";
  const many = (voucher.count ?? 1) > 1;
  if (many) {
    return day
      ? ` ${t("فيه {n} سند صرف بإجمالي {v} (أقدمهم {d}) هيفضلوا في التحصيلات — امسحهم بنفسك لو مش عايزهم.", { n: String(voucher.count), v: money(voucher.amount), d: day })}`
      : ` ${t("فيه {n} سند صرف بإجمالي {v} هيفضلوا في التحصيلات — امسحهم بنفسك لو مش عايزهم.", { n: String(voucher.count), v: money(voucher.amount) })}`;
  }
  return day
    ? ` ${t("فيه سند صرف {v} بتاريخ {d} هيفضل في التحصيلات — امسحه بنفسك لو مش عايزه.", { v: money(voucher.amount), d: day })}`
    : ` ${t("فيه سند صرف {v} هيفضل في التحصيلات — امسحه بنفسك لو مش عايزه.", { v: money(voucher.amount) })}`;
}

/**
 * **كلام حوار حذف الفاتورة: يقول اللي هيحصل بالفلوس** (٢٩ ديسمبر ٢٠٢٦).
 *
 * مينا (٢٠ ديسمبر): «حذف مستند ليه مرتجع ما يتمنعش — يسأل ويوضح، وبعد التأكيد يمسح المرتجع معاه».
 * فالقرار: الحذف بيمشي، والمرتجع بيمشي معاه. الغلط اللي اتلقط في المراجعة كان **السكوت**: الحوار
 * ما كانش بيقول قيمة المرتجع اللي بيتشال ولا فلوس السند المسجّل على الفاتورة، ولا كان بيحذّر لو
 * المرتجعات أكبر من الفاتورة نفسها (صافي البيع بيبقى سالب لو الفرق فضل على فاتورة تانية).
 *
 * الدالة دي بتبني السطور من أرقام محسوبة، وبتتقاس في `invoice-delete-text.test.ts`.
 */
export function deleteImpact({
  total,
  returnsCount,
  returnsTotal,
  paidTotal,
  refundVoucher,
  money,
}: {
  total: number;
  returnsCount: number;
  returnsTotal: number;
  paidTotal: number;
  /** سند الصرف بتاع مرتجع كاش اللي بيتشال مع الفاتورة — بيتقال بالرقم والتاريخ. */
  refundVoucher?: RefundVoucher | null;
  money: (n: number) => string;
}): { returnsLine: string; paidLine: string; refundLine: string; overReturn: boolean } {
  const returnsLine =
    returnsCount > 0
      ? ` ${t("عليها {n} مرتجع بإجمالي {v} — هيتحذفوا معاها، وكمياتهم هترجع للمخزون.", {
          n: String(returnsCount),
          v: money(returnsTotal),
        })}`
      : "";
  const paidLine =
    Math.abs(paidTotal) > 0.004
      ? ` ${t("وفي سندات مسجلة عليها حصّلت {v} — السندات دي هتفضل زي ما هي، امسحها من التحصيلات لو كانت بالغلط.", {
          v: money(paidTotal),
        })}`
      : ` ${t("أي سند دفع أو قبض مسجل عليها هيفضل زي ما هو")} — ${t("امسحه من التحصيلات لو كان بالغلط")}.`;
  // مرتجع أكبر من الفاتورة: الفرق بيفضل على حساب الطرف، فالحوار بيقولها صريحة قبل التأكيد.
  const overReturn = returnsCount > 0 && returnsTotal > total + 0.004;
  // **سند الصرف بتاع المرتجع الكاش** بيتقال لوحده: مش مربوط بالفاتورة، فسطر السندات فوق ما بيشوفهوش.
  const refundLine = refundVoucherLine(refundVoucher, money);
  return { returnsLine, paidLine, refundLine, overReturn };
}

/** سطر «صافي البيع» بعد الحذف — ما ينفعش يبقى سالب من غير ما يتقال. */
export function overReturnLine(excess: number, money: (n: number) => string): string {
  return t("المرتجعات أكبر من الفاتورة بـ{v} — الفرق هيفضل على حساب الطرف، مش هيتشال.", {
    v: money(excess),
  });
}
