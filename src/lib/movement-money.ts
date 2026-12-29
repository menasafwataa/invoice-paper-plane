/**
 * **قيمة الحركة بالفلوس — رقم واحد للشاشة والورق** (٢٩ ديسمبر ٢٠٢٦، قرار مينا: «أي رقم على الشاشة
 * لازم يبقى على الورق»).
 *
 * شاشة حركة الصنف بتعرض جنب كل حركة قيمتها (`delta × تكلفة الصنف`)، وورق/PDF/واتساب الحركة كانوا
 * بيعرضوا الكميات بس — فالمندوب اللي بيبعت الورقة للمحاسب ما يقدرش يطابق بالفلوس، ومعاه رقم على
 * الشاشة مش على الورق. الدالة دي بتتشارك بين الاتنين عشان ما يختلفوش تاني.
 *
 * القواعد: تكلفة مش معروفة (صفر أو أقل) ⇒ مفيش قيمة تُعرض (زي الشاشة بالحرف، مش صفر مضلّل)،
 * وحركة صفرية ⇒ مفيش قيمة.
 */
export function movementMoney(delta: number, cost: number): number {
  const c = Number(cost) || 0;
  if (!(c > 0)) return 0;
  const d = Number(delta) || 0;
  if (!d) return 0;
  return Math.round(d * c * 100) / 100;
}

/** مجموع عمود القيمة: نفس مجموع الشاشة بالحرف (كل صف مقرّب لقرشين ثم بيتجمع). */
export function movementMoneyTotal(deltas: Array<number>, cost: number): number {
  let sum = 0;
  for (const d of deltas) sum += movementMoney(d, cost);
  return Math.round(sum * 100) / 100;
}
