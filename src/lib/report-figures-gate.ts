/**
 * **التقرير ما يعرضش صفر قبل ما البيانات توصل** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع: /reports بتفتح على
 * «صافي البيع 0 — 0 فاتورة» حوالي ٨ ثواني قبل ما يبقى الرقم الصح).
 *
 * الصفر في تقرير فلوس بيتقرا «مفيش مبيعات»، مش «لسه بيتحمّل». الحالة هنا بتفرّق بين:
 * - `missing`: القايمة مش محمّلة على الجهاز خالص (رسالة «ناقصة» الموجودة أصلاً).
 * - `pending`: مفيش صفوف لسه والقراءة شغالة ⇒ الشاشة تقول «بيتحمّل» مش ٠.
 * - `ready`: فيه صفوف، أو الوضع محلي والجهاز هو المصدر (فاضي = فاضي فعلًا).
 */
export interface FiguresSources {
  invoiceRows: number;
  invoicesMissing: boolean;
  localOnly: boolean;
  settled: boolean;
}

export type FiguresState = "missing" | "pending" | "ready";

export function figuresState(s: FiguresSources): FiguresState {
  if (s.invoicesMissing) return "missing";
  if (s.invoiceRows > 0) return "ready";
  if (s.localOnly) return "ready";
  return s.settled ? "ready" : "pending";
}
