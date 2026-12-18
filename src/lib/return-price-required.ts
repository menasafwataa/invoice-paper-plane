/**
 * سعر ناقص في مرتجع مستقل (بدون فاتورة أصلية).
 *
 * المرتجع اللي بيبدأ من الرئيسية مالوش فاتورة أصلية، فالسعر بيمشي على: آخر سعر من المورد ← آخر سعر
 * اتدفع للصنف ← تكلفة الكارت ← **صفر**. الصفر آخر الطريق بيعدّي بصمت: الفاتورة بتتحفظ بقيمة غلط،
 * ومحدش بيسأل. ده بيحوّل الحالة لسؤال واضح بدل ما تسجّل رقم مش حقيقي.
 *
 * **متطفي عن قصد.** قرار «نوقف الحفظ ولا نكمّل» قرار مينا في الأرقام، فالكود جاهز وبيقف ورا العلم
 * ده لحد ما يقرر. وهو متطفي، مفيش أي سطر بيتغيّر في سلوك البرنامج.
 */
export const REQUIRE_RETURN_PRICE = false;

export interface PricedLine {
  product_name?: string | null;
  price?: number | string | null;
  promo_kind?: string | null;
}

/** السطور اللي سعرها صفر أو مش رقم. سطر الهدية اللي العرض ضافه بنفسه مش ناقص سعر. */
export function linesMissingPrice(items: PricedLine[]): PricedLine[] {
  return items.filter((it) => {
    if (it.promo_kind === "bonus") return false;
    const price = Number(it.price);
    return !Number.isFinite(price) || price <= 0;
  });
}

/** أول سطر ناقص السعر، أو null. الرسالة بتسمّي الصنف عشان يبقى واضح يكتب سعر إيه. */
export function firstLineMissingPrice(items: PricedLine[]): string | null {
  const line = linesMissingPrice(items)[0];
  if (!line) return null;
  const name = String(line.product_name ?? "").trim();
  return name || "—";
}
