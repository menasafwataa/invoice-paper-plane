/**
 * **ممنوع معرّف داخلي في مكان اسم حد** (٢٣ ديسمبر ٢٠٢٦، ٣١٠).
 *
 * شاشة «العهدة والسلف» طلّعت «مندوب local-» ٣ مرات على جهاز جديد: العضو كان من غير `display_name`،
 * والسطر كان بياخد أول ٦ حروف من `user_id` — وده معرّف داخلي، مش كلام حد يفهمه. نفس النمط كان في
 * شاشات الفريق والصلاحيات والتقارير والمخازن.
 *
 * الترتيب: الاسم ← كود المندوب (رقم بيفهمه الشغل) ← «مندوب». مفيش `local-` ولا UUID ولا `null`.
 */
export function memberLabel(
  m: { display_name?: string | null; rep_code?: string | null } | null | undefined,
  fallback = "مندوب",
): string {
  const name = String(m?.display_name ?? "").trim();
  if (name) return name;
  const code = String(m?.rep_code ?? "").trim();
  if (code) return code;
  return fallback;
}

/** معرّف داخلي بيتسرّب للشاشة؟ (`local-…`، UUID، صف id خام). */
export function looksInternalId(value: unknown): boolean {
  const s = String(value ?? "").trim();
  if (!s) return true;
  if (/^local[-_:]/i.test(s)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) return true;
  return false;
}
