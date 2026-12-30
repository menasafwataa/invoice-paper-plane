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
  /**
   * **رصيد الفرع لكل صنف: معروف لكام صنف؟** (٣٠ ديسمبر ٢٠٢٦، المراجع: «أصناف راكدة» بتقول «تمام —
   * مفيش أصناف راكدة» وهي مش قادرة تعرف — ٣٥١ من ٣٥٣ حركة مخزون من غير `product_id`، فرصيد كل صنف
   * مش متكوّن، وكل صنف بيطلع صفر ⇒ مفيش راكد). الصفر هنا معناه «مش عارف»، مش «مفيش».
   */
  stockCoverage?: { known: number; total: number };
}

export type StagnantState = "loading" | "ready" | "unknown";

export function stagnantState(s: StagnantSources): StagnantState {
  /**
   * **مفيش رصيد لأي صنف = مفيش حكم** (٣٠ ديسمبر ٢٠٢٦): الحكم بيركب على `qty > 0`، ولو الرصيد مش
   * متكوّن لكل الأصناف فالصفر مش «مفيش بضاعة» — هو «مش عارف». الشاشة تقولها بالكلام.
   */
  const cover = s.stockCoverage;
  if (cover && cover.total > 0 && cover.known === 0) return "unknown";
  if (s.mirrorRows > 0) return "ready";
  if (s.invoiceRows > 0) return "ready";
  // مفيش أي مصدر بيع على الجهاز: «راكد» حكم مش ممكن، والصح إن الشاشة تقول إنها مش عارفة.
  if (s.invoicesMissing) return "unknown";
  return "loading";
}
