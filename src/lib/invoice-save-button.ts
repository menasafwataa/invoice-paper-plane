/**
 * زرار الحفظ في آخر شاشة الفاتورة.
 *
 * البيع والشراء بيحفظوا من حوار «دفع»، لأن الفلوس بتتحدد هناك. المرتجع مالوش فلوس بتتحرك،
 * فكان لازم يعدّي على حوار الدفع عشان يتسجل — وده اللي كان بيخلي شاشة المرتجع من غير أي زرار
 * حفظ ظاهر. الفتحة دي بتقول الشاشة تعرض زرار حفظ صريح للمرتجع (وعرض السعر والتعديل)، وتسيب
 * «دفع» زي ما هو للبيع والشراء.
 */
export type SaveAction = "edit" | "return" | "quote" | "none";

export function saveActionFor(o: { editing: boolean; isReturn: boolean; isQuote: boolean }): SaveAction {
  if (o.editing) return "edit";
  if (o.isReturn) return "return";
  if (o.isQuote) return "quote";
  return "none";
}
