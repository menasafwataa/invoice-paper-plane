import { t } from "./i18n";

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
  money,
}: {
  total: number;
  returnsCount: number;
  returnsTotal: number;
  paidTotal: number;
  money: (n: number) => string;
}): { returnsLine: string; paidLine: string; overReturn: boolean } {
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
  return { returnsLine, paidLine, overReturn };
}

/** سطر «صافي البيع» بعد الحذف — ما ينفعش يبقى سالب من غير ما يتقال. */
export function overReturnLine(excess: number, money: (n: number) => string): string {
  return t("المرتجعات أكبر من الفاتورة بـ{v} — الفرق هيفضل على حساب الطرف، مش هيتشال.", {
    v: money(excess),
  });
}
