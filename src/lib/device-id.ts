/**
 * معرّف الجهاز: نص عشوائي بيتولد مرة واحدة على التليفون ويفضل في `localStorage`.
 *
 * بيتبعت مع كل طلب للسيرفر في هيدر `x-device-id`، وبيه `my_company_id()` تعرف الجهاز ده شغال في
 * أنهي شركة. قبل كده كان للحساب كله صف نطاق واحد، فجهازين على نفس الحساب بيتخانقوا عليه: جهاز
 * بيقرا شركة والتاني بيغيّر الصف، فكتابة الأول تروح شركة تانية (عيب ٣٣، ١٩ ديسمبر ٢٠٢٦).
 *
 * نفس المفتاح اللي بيستخدمه عدّاد الأجهزة (`install-ping`)، فمفيش معرّفين لجهاز واحد.
 */
const KEY = "install-device-id";

export function deviceId(): string {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return saved;
    const made =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `d-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(KEY, made);
    return made;
  } catch {
    // مساحة مقفولة أو وضع خاص: بنشتغل من غير نطاق جهاز، والسيرفر بيرجع لصف الحساب.
    return "";
  }
}
