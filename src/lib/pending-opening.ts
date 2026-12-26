import { storedUserId } from "@/lib/auth-session";
/**
 * **آخر رصيد افتتاحي كتبه المستخدم، لكل طرف** (٢٠ ديسمبر ٢٠٢٦).
 *
 * الصف على الجهاز بيتحدّث بعد ما الكتابة توصل السيرفر وترجع. بين اللحظتين، القراءة من الطابور
 * مش مضمونة: `writeOrQueue` بيبدأ دورة الإرسال في التو، والدورة بتشيل السطر من الطابور بسرعة —
 * فالقراءة بعدها بتلاقي طابور فاضي والصف لسه صفر ⇒ الشاشة تقول «اتحفظ» والرقم يفضل زي ما هو
 * (أو يرجع لورا بعد ما كان صح).
 *
 * الحل: القيمة اللي المستخدم شافها بنفسه بتتحفظ هنا وقت الحفظ، وتفضل معروضة لحد ما صف السيرفر
 * يوصل بنفس القيمة — ساعتها بتتشال.
 */
const key = (uid: string) => `opening-pending-v1:${uid}`;

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("opening-pending-change"));
}

function write(uid: string, map: Map<string, number>): void {
  try {
    store()?.setItem(key(uid), JSON.stringify(Object.fromEntries(map)));
  } catch {
    /* التخزين رفض: الشاشة هتقرا الطابور زي الأول، مش أسوأ من قبل */
  }
  announce();
}

export function readPendingOpenings(uid: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!uid) return out;
  try {
    const raw = store()?.getItem(key(uid));
    const obj = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const [id, value] of Object.entries(obj)) {
      const n = Number(value);
      if (id && Number.isFinite(n)) out.set(id, n);
    }
  } catch {
    /* قيمة قديمة بايظة: بنبدأ من فاضي */
  }
  return out;
}

/** المستخدم كتب رقم وداس حفظ: ده اللي هيتعرض لحد ما السيرفر يقول غيره. */
export function rememberPendingOpening(uid: string | null, partyId: string | null | undefined, value: unknown): void {
  if (!uid || !partyId) return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  const map = readPendingOpenings(uid);
  map.set(partyId, n);
  write(uid, map);
}

/**
 * الصف وصل من السيرفر بالقيمة اللي كنا مستنيينها: القيمة المعلّقة اتسوّت وبتتشال.
 * الصف اللي لسه بالقيمة القديمة ما بيمسحش حاجة — القيمة المعلّقة تفضل معروضة.
 */
/**
 * **الافتتاحي المحلي لكل طرف، مرة واحدة** (٢٤ ديسمبر ٢٠٢٦، عيب ٣٥٠).
 *
 * الافتتاحي بيتكتب في المخزن المحلي قبل ما ينزل في صف الطرف، و`parties.tsx` وحده كان بيقراه —
 * فشاشة التحصيلات والرئيسية وفاتورة جديدة كانوا بياخدوا صف بصفر: «إجمالي المستحق ٣٠» بدل ٥٣٠.
 * دالة واحدة للكل، وتتنادى مرة في `useMemo` مش لكل صف.
 */
export function pendingOpeningsNow(): Map<string, number> {
  // مفيش مستخدم ⇒ مفيش فضاء مفاتيح: خرطوشة فاضية بدل قراءة `""` اللي بترجّع صفر دايمًا.
  const uid = storedUserId();
  return uid ? readPendingOpenings(uid) : new Map<string, number>();
}

export function settlePendingOpenings(uid: string | null, rows: Array<{ id?: string | null; opening_balance?: unknown }>): void {
  if (!uid || rows.length === 0) return;
  const map = readPendingOpenings(uid);
  if (map.size === 0) return;
  let changed = false;
  for (const row of rows) {
    const id = row?.id;
    if (!id) continue;
    const waiting = map.get(id);
    if (waiting === undefined) continue;
    if (Math.abs(Number(row.opening_balance ?? 0) - waiting) < 0.005) {
      map.delete(id);
      changed = true;
    }
  }
  if (changed) write(uid, map);
}
