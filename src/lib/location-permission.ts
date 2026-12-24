/**
 * **إذن المكان أول ما البرنامج يفتح** (طلب مينا، ٢٤ ديسمبر ٢٠٢٦).
 *
 * المكان بيتسجل لما يدوس زرار في شاشة الطرف، بس الإذن نفسه بيتطلب مرة واحدة عند أول فتح — عشان
 * ما يبقاش أول استخدام هو أول مرة يشوف فيها نافذة الإذن وهو مستعجل. لو رفض، البرنامج ما بيسألش تاني
 * لوحده، والزرار في شاشة الطرف بيطلب تاني وقت الاستخدام.
 */
const ASKED_KEY = "location-permission-asked-v1";

export function askLocationPermissionOnce(): void {
  if (typeof navigator === "undefined" || !navigator.geolocation) return;
  try {
    if (localStorage.getItem(ASKED_KEY)) return;
    localStorage.setItem(ASKED_KEY, "1");
  } catch {
    // مفيش تخزين: منسألش كل مرة، بنسيب الطلب لوقت الاستخدام.
    return;
  }
  try {
    navigator.geolocation.getCurrentPosition(
      () => undefined,
      () => undefined,
      { timeout: 8000, maximumAge: 600_000 },
    );
  } catch {
    // الإذن مش متاح في البيئة دي (متصفح قديم/سطح مكتب) — الزرار بيقول له وقت الاستخدام.
  }
}
