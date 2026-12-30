/**
 * **الوحدة ما تطلعش `undefined`** (٣٠ ديسمبر ٢٠٢٦، مينا شافها بعينه على ٤٧٧).
 *
 * في «حركة الصنف» لصنف «أرز مصري ١ كجم» كان مكتوب «الرصيد الحالي: undefined 102» و«خارج (فواتير):
 * undefined 0» — الصنف مالوش وحدة مسجّلة، والشاشة كانت بتحط `p.unit` زي ما هو. كلمة إنجليزي على
 * شاشة عربي، ورقم بلا معنى جنبها.
 *
 * القاعدة: أي صنف مالوش وحدة يتقرا «قطعة» — الوحدة الافتراضية اللي مينا بيبيع بيها — والوحدة
 * الفاضية (`""` أو مسافات) زي الغايبة بالحرف.
 */
export const DEFAULT_UNIT = "قطعة";

/** وحدة الصنف للعرض: «قطعة» لو مفيش وحدة مسجّلة. ما بترجّعش `undefined` أبدًا. */
export function unitOf(party: { unit?: unknown } | null | undefined): string {
  const raw = party?.unit;
  const text = typeof raw === "string" ? raw.trim() : raw === null || raw === undefined ? "" : String(raw).trim();
  return text || DEFAULT_UNIT;
}

/**
 * **الوحدة كزيادة على الكمية** (٣٠ ديسمبر ٢٠٢٦، نمط موجود في `share.ts:608` و`orders.tsx:357`
 * و`new-order.tsx:484`): `formatQty(q) + unitSuffix(p)` — بتطلع « ١٠٢ كجم» أو « ١٠٢» بس،
 * وعمرها ما بتطبع `undefined`.
 *
 * الفرق عن `unitOf`: `unitOf` للخانة اللي لازم تقول وحدة (كارت «الرصيد الحالي») وترجّع «قطعة»؛
 * `unitSuffix` للسطر اللي الوحدة فيه اختيارية وما ينفعش يبقى فيه كلمة زيادة.
 */
export function unitSuffix(party: { unit?: unknown } | null | undefined): string {
  const raw = party?.unit;
  const text = typeof raw === "string" ? raw.trim() : "";
  return text ? ` ${text}` : "";
}
