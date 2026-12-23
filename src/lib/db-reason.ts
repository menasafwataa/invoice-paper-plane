import { t } from "@/lib/i18n";

/**
 * سبب رفض السيرفر بكلام يفهمه المستخدم.
 *
 * نص Postgres/PostgREST الخام — «duplicate key value violates unique constraint
 * "invoices_company_number"»، «permission denied for table payments» — كان بيظهر تحت عنوان عربي
 * في توست الرفض، فالرسالة كلها بقت إنجليزي في نص عربي (٢٣ ديسمبر ٢٠٢٦). المستخدم مش محتاج اسم
 * القيد ولا رقم الخطأ: محتاج يعرف يعمل إيه. النص الخام بيتكتب في الكونسول، واللي على الشاشة عربي.
 */
const ARABIC = /[\u0600-\u06FF]/;

/** الجملة اللي شاشة البرنامج كتبتها بنفسها بالعربي: هي المطلوبة، ما تتلفش. */
export const isOwnArabicMessage = (raw: string): boolean => ARABIC.test(raw);

/**
 * السبب المعروف بالعربي، أو `null` لما الرسالة مش من الحالات المعروفة.
 */
export function dbReason(raw: string): string | null {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  if (isOwnArabicMessage(text)) return text;
  const m = text.toLowerCase();
  if (/duplicate key|unique constraint|already exists|23505/.test(m)) return t("الحركة مكرّرة — نفس المستند أو نفس الاسم موجود بالفعل");
  if (/row-level security|permission denied|not authorized|insufficient privilege|42501/.test(m)) return t("مش مسموح لك بالإجراء ده على الحساب");
  if (/jwt|not authenticated|invalid claim|token is expired|refresh token/.test(m)) return t("لازم تسجل دخول من جديد وبعدها جرّب");
  if (/foreign key|23503/.test(m)) return t("مرتبط بسجل اتشال — افتح المستند وحدّثه");
  if (/null value in column|not-null|23502/.test(m)) return t("في خانة مطلوبة فاضية");
  if (/check constraint|23514/.test(m)) return t("القيمة دي مش مقبولة في الخانة");
  if (/value too long|22001/.test(m)) return t("النص أطول من المسموح");
  if (/invalid input syntax|22p02|invalid date/.test(m)) return t("في رقم أو تاريخ مش مقروء");
  if (/could not find the function|schema cache|does not exist|42883|pgrst202/.test(m)) return t("العملية دي مش متجهزة على السيرفر — نزّل آخر تحديث للبرنامج");
  if (/timeout|timed out|canceling statement/.test(m)) return t("السيرفر اتأخر — جرّب تاني");
  return null;
}

/** سبب رفض حركة في الطابور: الحالات المعروفة بالعربي، وغيرها جملة واحدة مفهومة. */
export function refusalReason(raw: string): string {
  return dbReason(raw) ?? t("السيرفر رفض الحركة — جرّب تاني، ولو اتكررت ابعتلنا صورة الشاشة");
}

/** سبب فشل خطوة في استيراد القديم: نفس الترجمات، بجملة احتياطية عن الاستيراد. */
export function importReason(raw: string): string {
  return dbReason(raw) ?? t("الخطوة دي وقفت — جرّب تاني، ولو اتكررت ابعتلنا صورة الشاشة");
}
