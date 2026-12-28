import { persistedWriteSeq } from "./write-seq";

/**
 * **أرصدة الأطراف محفوظة، والرئيسية ما بتبنيش القاعدة** (٢٨ ديسمبر ٢٠٢٦، قرار الوالد: «انقل الرصيد
 * لملخص محفوظ بنفس بوابة البصمة، والقاعدة ما تتبنيش على الرئيسية»).
 *
 * القاعدة (`localDbBalances`) كانت بتتبني أول ما الرئيسية تفتح — ١٥٫٥ ميجا SQLite في ذاكرة WASM على
 * المسار الحرج — فالشاشة تاخد **٣٬١٢٧ مللي** ×8 وذاكرتها **٦٩٫١ ميجا**. الأرقام نفسها محسوبة من
 * القاعدة، فبتتحفظ هنا مع **بصمة الكتابة** (`persistedWriteSeq`) وبتتقرا فورًا في الفتح الجاي.
 *
 * **القاعدة اللي ممنوع تتكسر:** لو البصمة مش مطابقة، الملخص **مش صالح** — الشاشة تقول «لسه بيتحسب»
 * وتستنى القاعدة، وما بتعرضش رقم من ملخص بايت أبدًا. مفيش رقم مخمّن على الرئيسية.
 */
const keyOf = (userId: string) => `balances:v1:${userId}`;

export function readBalanceCache(userId: string | null | undefined): { seq: number; map: Map<string, number> } | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(keyOf(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { seq?: number; map?: Record<string, number> };
    if (!parsed || typeof parsed.seq !== "number" || !parsed.map) return null;
    const map = new Map<string, number>();
    for (const [id, value] of Object.entries(parsed.map)) {
      const n = Number(value);
      if (id && Number.isFinite(n)) map.set(id, n);
    }
    return { seq: parsed.seq, map };
  } catch {
    return null;
  }
}

export function writeBalanceCache(userId: string | null | undefined, map: Map<string, number>): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    const flat: Record<string, number> = {};
    for (const [id, value] of map) flat[id] = value;
    localStorage.setItem(keyOf(userId), JSON.stringify({ seq: persistedWriteSeq(userId), map: flat }));
  } catch {
    // التخزين رفض: مفيش ملخص، والشاشة تستنى القاعدة. مفيش رقم قديم بيتعرض.
  }
}

/**
 * الملخص صالح؟ نفس بصمة الكتابة الحالية بس. أي حفظ/تعديل/حذف/استعادة بيزوّد البصمة ⇒ `null` ⇒
 * الشاشة تقرا من القاعدة (وتستنى لحد ما ترد).
 */
export function freshBalanceCache(userId: string | null | undefined): Map<string, number> | null {
  const hit = readBalanceCache(userId);
  if (!hit) return null;
  if (hit.seq !== persistedWriteSeq(userId)) return null;
  return hit.map;
}
