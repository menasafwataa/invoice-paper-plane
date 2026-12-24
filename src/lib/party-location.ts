/**
 * **مكان العميل والمورد** (طلب مينا، ١٨ و٢٤ ديسمبر ٢٠٢٦).
 *
 * المكان بيتحفظ على الجهاز جنب الطرف، مش على السيرفر: البرنامج محلي بالكامل، والمرايا هي المصدر.
 * التخزين مفتاح واحد لكل جهاز (`party-locations-v1:<uid>`) جوّاه خريطة `partyId → {lat, lng, label, at}`،
 * فمفيش أي تغيير في جدول `customers`/`suppliers` ولا ميجريشن، ومفيش أي رقم بيتغيّر.
 */
export const PARTY_LOCATIONS_KEY = "party-locations-v1";

export interface PartyLocation {
  lat: number;
  lng: number;
  /** الاسم اللي بيتكتب تحت المكان في الكارت — الشارع أو «موقع العميل». */
  label: string;
  /** وقت التسجيل، عشان يبان لو المكان قديم. */
  at: number;
}

type Store = Record<string, PartyLocation>;

const storeKey = (userId: string) => `${PARTY_LOCATIONS_KEY}:${userId}`;

function read(userId: string): Store {
  if (typeof localStorage === "undefined" || !userId) return {};
  try {
    const parsed = JSON.parse(localStorage.getItem(storeKey(userId)) ?? "{}") as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Store = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const v = value as Partial<PartyLocation> | null;
      if (!v) continue;
      const lat = Number(v.lat);
      const lng = Number(v.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
      out[id] = { lat, lng, label: String(v.label ?? ""), at: Number(v.at) || 0 };
    }
    return out;
  } catch {
    return {};
  }
}

/** كل الأماكن المحفوظة على الجهاز. */
export function readPartyLocations(userId: string): Store {
  return read(userId);
}

/** مكان طرف واحد، أو `null` لو مالوش مكان. */
export function partyLocationOf(userId: string, partyId: string | null | undefined): PartyLocation | null {
  if (!partyId) return null;
  return read(userId)[partyId] ?? null;
}

/**
 * **الحفظ بيرفض الإحداثيات الغلط** بدل ما يكتب صفر في البحر: أي قيمة مش رقم، أو برّه المدى، بترمي.
 */
export function savePartyLocation(
  userId: string,
  partyId: string,
  location: { lat: number; lng: number; label?: string },
  now = Date.now(),
): PartyLocation {
  if (!userId) throw new Error("مفيش مستخدم معروف على الجهاز — المكان ما اتسجلش");
  if (!partyId) throw new Error("مفيش طرف — المكان ما اتسجلش");
  const lat = Number(location.lat);
  const lng = Number(location.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error("إحداثيات المكان مش أرقام");
  if (lat < -90 || lat > 90) throw new Error("خط العرض برّه المدى");
  if (lng < -180 || lng > 180) throw new Error("خط الطول برّه المدى");
  const next = { ...read(userId), [partyId]: { lat, lng, label: String(location.label ?? ""), at: now } };
  localStorage.setItem(storeKey(userId), JSON.stringify(next));
  return next[partyId]!;
}

/** مسح المكان (لو اتصوّر غلط). */
export function clearPartyLocation(userId: string, partyId: string): void {
  const all = read(userId);
  if (!(partyId in all)) return;
  delete all[partyId];
  localStorage.setItem(storeKey(userId), JSON.stringify(all));
}

/** لينك الخريطة اللي بيتفتح بالضغطة على المكان. */
export function mapLinkFor(location: PartyLocation): string {
  return `https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}`;
}

/** السطر اللي بيتكتب في الكارت. */
export function locationLabel(location: PartyLocation | null): string {
  if (!location) return "";
  return location.label.trim() || "مكان العميل";
}
