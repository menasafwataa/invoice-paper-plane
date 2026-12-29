import { round2 } from "./format";

/**
 * سعر السطر بعد ما تبدّل وحدته (قطعة ⇄ كرتونة).
 *
 * الكمية والتكلفة المجمّدة بيتحوّلوا بالمعامل في `new-invoice.tsx`. السعر كان ليه قاعدة واحدة
 * للكل: **سعر الصنف دلوقتي** (سعر بيع الكرتونة، أو آخر سعر اتدفع، أو سلسلة الشراء).
 *
 * وده صح على فاتورة بيع أو شراء جديدة، وغلط على **سطر مرتجع**: سطر المرتجع متولّد من سطر الفاتورة
 * الأصلية بسعرها، والعميل بيرجّع اللي دفعه. إعادة تسعيره من سعر الصنف بتحرّك مبلغ المرتجع لوحده:
 * كرتونة اتورّدت بـ٦٠٠ (٥٠ للقطعة)، و«سعر بيع الكرتونة» على الكارت بقى ٧٠٠ → تبديل السطر لقطع
 * كان بيرجّع ٧٠٠ × ١٢ = ٨٬٤٠٠ بدل ٧٬٢٠٠ اللي اتدفعوا فعلاً.
 *
 * قاعدة المرتجع: **سعر الوحدة الأساسية اللي على السطر هو اللي يفضل**، والسعر الجديد = سعر الوحدة ×
 * معامل الوحدة الجديدة. يعني تبديل الوحدة بيغيّر شكل السطر، مش قيمته.
 */
export function unitSwitchPrice(input: {
  /** سعر السطر الحالي، بوحدته الحالية. */
  price: number;
  /** معامل الوحدة اللي السطر مكتوب بيها دلوقتي (١٢ للكرتونة). */
  fromFactor: number;
  /** معامل الوحدة اللي بيتحوّل ليها (١ للقطعة). */
  toFactor: number;
  /** السطر بتاع مرتجع (بيع أو شراء): سعره بيتبع الفاتورة الأصلية. */
  isReturn: boolean;
  /** فاتورة شراء: السعر من سلسلة الشراء، مش من سعر بيع الكرتونة. */
  isPurchase: boolean;
  /** سعر الوحدة الأساسية من سلسلة السعر (`priceFor`). */
  basePrice: number;
  /** `unit2_price` — سعر بيع الكرتونة على كارت الصنف. */
  cartonPrice: number;
  /**
   * **سعر القايمة للوحدة الأساس** (٢٩ ديسمبر ٢٠٢٦، قرار مينا): لما العميل ليه سعر متفق عليه، سطر
   * الكرتونة = سعر القايمة × معامل الوحدة (١٥ × ١٢ = ١٨٠)، مش سعر الكرتونة المعلن (٢٤٠). اتفاق
   * العميل ما يتلغيش بمجرد تبديل الوحدة.
   */
  listPrice?: number | null | undefined;
}): number {
  const from = Number(input.fromFactor) || 1;
  const to = Number(input.toFactor) || 1;
  const price = Math.max(Number(input.price) || 0, 0);
  if (input.isReturn) {
    // نفس سعر الوحدة الأساسية اللي على السطر، مضروب في معامل الوحدة الجديدة.
    const perBase = price / from;
    return Math.max(round2(perBase * to), 0);
  }
  if (input.isPurchase) return Math.max(round2((Number(input.basePrice) || 0) * to), 0);
  if (to > 1) {
    // **القايمة الأول** — نفس ترتيب `openingPrice`: اتفاق العميل، وبعده سعر الكرتونة المعلن.
    const listed = Number(input.listPrice) || 0;
    if (listed > 0) return Math.max(round2(listed * to), 0);
    const carton = Number(input.cartonPrice) || 0;
    return Math.max(carton > 0 ? round2(carton) : round2((Number(input.basePrice) || 0) * to), 0);
  }
  return Math.max(round2(Number(input.basePrice) || 0), 0);
}

/**
 * الكمية بعد تبديل الوحدة، من غير round-trip.
 *
 * العيب (١٩ ديسمبر ٢٠٢٦): ٢ قطعة ← «كرتونة (١٢)» = ٠٫١٦٧، والرجوع «قطعة» = ٠٫١٦٧ × ١٢ = **٢٫٠٠٤**،
 * والإجمالي ١٩٠٫٣٨ بدل ١٩٠. والـSQL بيحسب حركة المخزون بـ`qty × unit_factor`، فالتقريب ده يوصل
 * للمخزون كمان، مش للشاشة بس.
 *
 * القاعدة: **الكمية بوحدة الأساس هي الحقيقة**. التحويل بيتحسب من جديد كل مرة (qty × from ÷ to)،
 * ولو الناتج مش بيتكتب بدقة على ٣ خانات (زي ٢÷١٢) بنرجّع `exact: false` — والنداء اللي بياخد
 * القرار بيرفض التبديل بدل ما يقرّب في السكوت.
 */
export function unitSwitchQty(input: { qty: number; fromFactor: number; toFactor: number }): { qty: number; exact: boolean } {
  const from = Number(input.fromFactor) || 1;
  const to = Number(input.toFactor) || 1;
  const base = (Number(input.qty) || 0) * from;
  const target = base / to;
  const rounded = Math.round(target * 1000) / 1000;
  // نص أصغر خانة (٠٫٠٠٠٥ وحدة): أقل من أي فرق حقيقي بيكتبه المستخدم، وأكبر من خطأ الفاصلة العائمة.
  return { qty: rounded, exact: Math.abs(rounded * to - base) < 0.0005 };
}

/**
 * **السطر كله بعد تبديل الوحدة** — الكمية والسعر والتكلفة المجمّدة مع بعض.
 *
 * الدالة دي هي اللي الشاشة بتناديها في الاتجاهين (`applyUnit`)، فالحارس بيقيس المعالج نفسه مش
 * الدالة المساعدة لوحدها. العيب اللي اتقفل بيها (١٩ ديسمبر ٢٠٢٦): الكمية كانت بتتحوّل والسعر يفضل
 * سعر الكرتونة — مرتجع ١٢ قطعة × ٥٠ = ٦٠٠، دوسة «كرتونة (١٢)» بقى ١ × ٧٢٠ = ٧٢٠، و١٢٠ ج على
 * العميل من نفس الكمية ونفس الأصل.
 *
 * `exact: false` معناها السطر ما اتحوّلش (الكسر مش بيتكتب بدقة) — والنداء اللي بياخد القرار بيرفض.
 */
export function unitSwitchLine(input: {
  qty: number;
  price: number;
  unitCost: number;
  fromFactor: number;
  toFactor: number;
  isReturn: boolean;
  isPurchase: boolean;
  basePrice: number;
  cartonPrice: number;
  /** سعر قايمة العميل للوحدة الأساس، لو ليه قايمة (قرار مينا، ٢٩ ديسمبر ٢٠٢٦). */
  listPrice?: number | null | undefined;
}): { qty: number; price: number; unitCost: number; exact: boolean } {
  const from = Number(input.fromFactor) || 1;
  const moved = unitSwitchQty({ qty: input.qty, fromFactor: from, toFactor: input.toFactor });
  const price = unitSwitchPrice({
    price: input.price,
    fromFactor: from,
    toFactor: input.toFactor,
    isReturn: input.isReturn,
    isPurchase: input.isPurchase,
    basePrice: input.basePrice,
    cartonPrice: input.cartonPrice,
    listPrice: input.listPrice,
  });
  // التكلفة المجمّدة بتتحوّل بنفس المعامل: السيرفر بياخد `unit_cost` من الموبايل زي ما هو.
  const cost = Number(input.unitCost) || 0;
  const unitCost = cost > 0 ? Math.round((cost * (Number(input.toFactor) || 1)) / from * 10000) / 10000 : cost;
  return { qty: moved.qty, price, unitCost, exact: moved.exact };
}
