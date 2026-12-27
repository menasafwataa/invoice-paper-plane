/**
 * **«أصناف راكدة» ما تحكمش قبل ما بيانات البيع توصل** (٢٧ ديسمبر ٢٠٢٦، قياس المراجع: أول قراءة
 * بتقول راكد، وبعد ٦ ثواني بتتصحح).
 *
 * السبب: `lastSale` بيتبني من تاريخ البيع، وده فاضي لحد ما الميرور/القايمة توصل. وفاضي معناها
 * «مفيش بيع» ⇒ كل صنف له رصيد يطلع «راكد». الحكم هنا بيتعلق على وجود مصدر بيع فعلي، مش على صفر.
 */
export interface StagnantSources {
  /** صفوف ميرور البنود (المصدر الأول). */
  mirrorRows: number;
  /** القايمة اللي على الشاشة (المصدر البديل). */
  invoiceRows: number;
  /** قايمة الفواتير نفسها مش محمّلة على الجهاز. */
  invoicesMissing: boolean;
}

export type StagnantState = "loading" | "ready" | "unknown";

export function stagnantState(s: StagnantSources): StagnantState {
  if (s.mirrorRows > 0) return "ready";
  if (s.invoiceRows > 0) return "ready";
  // مفيش أي مصدر بيع على الجهاز: «راكد» حكم مش ممكن، والصح إن الشاشة تقول إنها مش عارفة.
  if (s.invoicesMissing) return "unknown";
  return "loading";
}
