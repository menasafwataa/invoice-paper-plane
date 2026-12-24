/**
 * **سقف تشغيل «الرصيد المخزّن بيتحرك»** (٢٤ ديسمبر ٢٠٢٦).
 *
 * قبل السقف: المستندات كانت بتتحسب **وقت العرض** (المخزّن + حركة المستندات)، والرقم المخزّن ما
 * بيتغيّرش. بعد السقف: الحفظ بيحرّك الرقم المخزّن نفسه.
 *
 * لو حسبنا الاتنين مع بعض، المستند بيتحسب مرتين. ولو شيلنا المستندات القديمة كلها، أرقام الشغل
 * القديم تتغيّر — وده مرفوض: «دي فلوس ناس». عشان كده السقف **لحظة أول تشغيل للنسخة دي على الجهاز**،
 * بتتخزن مرة واحدة وما تتغيّرش: المستندات الأقدم منها بتتحسب زي الأول بالظبط، والأحدث بس هي اللي
 * بقت جوّه المخزّن.
 */
const KEY = "stock-cutover:v1";

export function readStockCutover(userId: string | null | undefined): number | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(`${KEY}:${userId}`);
    const at = raw ? Number(raw) : NaN;
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

/** لحظة السقف، وبتتكتب أول مرة بس. */
export function stockCutoverAt(userId: string | null | undefined, now = Date.now()): number | null {
  if (!userId || typeof localStorage === "undefined") return null;
  const known = readStockCutover(userId);
  if (known !== null) return known;
  try {
    localStorage.setItem(`${KEY}:${userId}`, String(now));
  } catch {
    /* جهاز ما بيكتبش: السقف يبقى لحظة القراءة، والرقم ما بيتغيّرش في كل الأحوال */
  }
  return now;
}

/** المستند اللي حركته لسه بتتحسب وقت العرض (أقدم من السقف). */
export function beforeCutover(createdAt: string | null | undefined, cutover: number | null): boolean {
  if (cutover === null) return true;
  const at = Date.parse(String(createdAt ?? ""));
  if (!Number.isFinite(at)) return true;
  return at < cutover;
}
