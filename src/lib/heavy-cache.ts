import type { QueryClient } from "@tanstack/react-query";

/**
 * **تفريغ الكاش التقيل بعد التنقل** (٣٠ ديسمبر ٢٠٢٦، مينا: «تجميد أثناء التنقل بين الشاشات»).
 *
 * كاش React Query كان بيسيب نتيجة كل شاشة في الرام ٥ دقايق بعد ما تسيبها، فكل تنقل بيضيف نسخة
 * تانية من نفس الفواتير والسطور. قياس المراجع: شاشة التقارير +١٩٧٫٩ ميجا · الفواتير +٦٠٫٧ ·
 * الحسابات +٤٩ · المخزون +٣٨٫٨ · القمة ٦٨٩٫٦.
 *
 * القاعدة هنا: **دورة حياة الكاش بس**. مفيش أي استعلام أو حساب أو رقم بيتغيّر — البيانات في قاعدة
 * الجهاز زي ما هي، اللي بيتشال هو نسخة الرام بعد ما مفيش شاشة مفتوحة بتستخدمها.
 *
 * الحماية المهمة: `getObserversCount() > 0` يعني فيه شاشة مفتوحة دلوقتي بتقرا النتيجة دي — مش
 * بنلمسها. من غير الحماية دي كان ممكن نفضّي بيانات شاشة فاتحة في نص شغل.
 */
export const HEAVY_QUERY_ROOTS = [
  "invoices", // القايمة الكاملة
  "invoices_full", // التاريخ كله
  "invoices_lines_since", // سطور التقارير — أكبر بند في الذاكرة
  "invoice_items", // كل السطور
  "party_balances", // أرصدة العملاء
  "party_aging", // أعمار الديون
  "local_db_balances", // الأرصدة من قاعدة الجهاز
] as const;

const HEAVY = new Set<string>(HEAVY_QUERY_ROOTS);

/**
 * بيشيل من الرام كل نتيجة تقيلة **مفيش شاشة مفتوحة بتستخدمها**، وبيرجّع عدد اللي اتشال
 * (يتقاس في التست وفي سجل الأخطاء).
 */
export function releaseHeavyQueries(qc: QueryClient): number {
  let removed = 0;
  for (const query of qc.getQueryCache().findAll()) {
    if (query.getObserversCount() > 0) continue;
    const root = query.queryKey[0];
    if (typeof root !== "string" || !HEAVY.has(root)) continue;
    qc.removeQueries({ queryKey: query.queryKey, exact: true });
    removed += 1;
  }
  return removed;
}
