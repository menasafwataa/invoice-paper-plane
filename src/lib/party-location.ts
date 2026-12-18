/**
 * لوكيشن العميل والمورد: تحويل الإحداثيات لرابط خريطة، وفحص إنها إحداثيات حقيقية.
 *
 * **الرابط بيفتح خرائط جوجل في تطبيق الخرائط** — مفيش خريطة جوّه البرنامج (بتنزّل بلاطات من النت،
 * والبرنامج بيشتغل أوفلاين). الطرف اللي مالوش لوكيشن ما بيعملش رابط، وما بنخترعش إحداثيات من العنوان:
 * العنوان اللي اتكتب بالإيد بيتفتح بحث، مش نقطة.
 */

/** إحداثيات صالحة؟ (خط العرض -٩٠..٩٠، خط الطول -١٨٠..١٨٠، ومش صفر/صفر في البحر). */
export function validPoint(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  const a = Number(lat);
  const b = Number(lng);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a < -90 || a > 90 || b < -180 || b > 180) return null;
  if (a === 0 && b === 0) return null;
  return { lat: a, lng: b };
}

/** رابط خرائط جوجل لنقطة، أو بحث بالعنوان لو مفيش إحداثيات. */
export function mapsUrl(party: { lat?: unknown; lng?: unknown; address?: string | null; name?: string | null }): string | null {
  const point = validPoint(party.lat, party.lng);
  if (point) return `https://www.google.com/maps/search/?api=1&query=${point.lat},${point.lng}`;
  const text = (party.address ?? "").trim() || (party.name ?? "").trim();
  if (!text) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text)}`;
}

/** المسافة بالكيلومتر بين نقطتين (هافرساين) — لترتيب العملاء الأقرب في الزيارة. */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}
