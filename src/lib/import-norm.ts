/**
 * تطبيع الاسم للمقارنة — **نسخة JS مطابقة لـ`import_norm` في القاعدة بالحرف**.
 *
 * كانت فيه تلات نسخ مختلفة: `import_norm` (ة→ه · ى→ي)، و`sheet/plan.ts` (مفيش تحويل)،
 * و`legacy/plan.ts matchKey` (ى→ا). فالمعاينة تقول «جديد» والقاعدة تعدّل عميل موجود:
 * «شركه الفتح» في الملف و«شركة الفتح» في البرنامج → الخطة `create:3` والقاعدة
 * `1 جديد + 2 تحديث`، و٩٠٠٠ جنيه نزلوا من الأرصدة من غير ما حد شافهم (مراجعة ٤/١٠٠،
 * ١٨ ديسمبر ٢٠٢٦).
 *
 * القاعدة:
 *   select btrim(regexp_replace(translate(lower(coalesce(p,'')), 'أإآٱىة', 'اااايه'), '\s+', ' ', 'g'))
 * ودي نفس الخطوات بنفس الترتيب.
 */
const TRANSLATE: Record<string, string> = {
  "أ": "ا",
  "إ": "ا",
  "آ": "ا",
  "ٱ": "ا",
  "ى": "ي",
  "ة": "ه",
};

export function importNorm(value: string | null | undefined): string {
  let out = String(value ?? "").toLowerCase();
  out = out.replace(/[أإآٱىة]/g, (c) => TRANSLATE[c] ?? c);
  out = out.replace(/\s+/g, " ");
  return out.trim();
}

/**
 * مفتاح الموبايل — نفس `import_phone_key` في القاعدة: آخر ٩ أرقام، و`null` لو أقل من ٧.
 * `01012345678` و`+201012345678` و`1012345678` نفس الرقم.
 */
export function importPhoneKey(raw: string | null | undefined): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length < 7) return null;
  return digits.slice(-9);
}
