import { formatQty } from "./format";

/**
 * معاينة الوحدة في شاشة الصنف، بالكلام.
 *
 * الخانة اسمها «الوحدة الثانية = كم وحدة أساسية؟» وبتقبل أي رقم أكبر من صفر. اللي بيكتب ٠٫٥ وهو
 * قاصد «الكرتونة فيها ١٢» بيلاقي كل بيع بالوحدة التانية بيخصم نص الكمية (مينا، ١٦ ديسمبر ٢٠٢٦:
 * «صنف كان فيه ١٠، بعت منه ٦، هلاقي ٧»). السطور دي بتقول اللي هيتسجل قبل ما يحفظ.
 */
export interface UnitPreview {
  baseUnit: string;
  secondName: string;
  factor: number;
}

/** «1 كرتونة = 12 قطعة» — أو لا شيء لما الخانة ناقصة. */
export function unitPreviewText(p: UnitPreview): string | null {
  const name = (p.secondName ?? "").trim();
  const base = (p.baseUnit ?? "").trim();
  const factor = Number(p.factor);
  if (!name || !base) return null;
  if (!Number.isFinite(factor) || factor <= 0) return null;
  return `1 ${name} = ${formatQty(factor)} ${base}`;
}

/**
 * تحذير لما المعامل أصغر من الوحدة الأساسية — تحذير مش منع: «الكيس نص كيلو» إعداد صح، بس اللي
 * قصده العكس بيلاقي الخصم نص.
 */
export function unitPreviewWarning(factor: number): string | null {
  const f = Number(factor);
  if (!Number.isFinite(f) || f <= 0) return null;
  if (f >= 1) return null;
  return "الوحدة التانية أصغر من الأساسية — ده صح لو فعلاً الكيس نص كيلو، غلط لو المقصود العكس.";
}

/** «الرصيد 10 قطعة = 0.83 كرتونة» — عشان يشوف الرصيد بعين الوحدة اللي بيبيع بيها. */
export function stockInSecondUnitText(p: UnitPreview & { qty: number }): string | null {
  const name = (p.secondName ?? "").trim();
  const base = (p.baseUnit ?? "").trim();
  const factor = Number(p.factor);
  const qty = Number(p.qty);
  if (!name || !base) return null;
  if (!Number.isFinite(factor) || factor <= 0) return null;
  if (!Number.isFinite(qty) || qty <= 0) return null;
  const inSecond = Math.round((qty / factor) * 100) / 100;
  return `الرصيد ${formatQty(qty)} ${base} = ${formatQty(inSecond)} ${name}`;
}
