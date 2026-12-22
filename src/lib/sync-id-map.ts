/**
 * **إقرار المزامنة: المعرّف المحلي ومعرّف السيرفر لنفس المستند** (٢٢ ديسمبر ٢٠٢٦).
 *
 * المستند اللي بيتعمل على التليفون بياخد معرّف من الجهاز، والسيرفر بيدّيه معرّف تاني لما يستلمه.
 * النسختين بيتحسبوا في الرصيد مرتين: مرتجع اتعدّل من ٥٠ لـ١٠٠ اتخصم ١٥٠، والحساب السابق طلع ٣٥٧٠
 * بدل ٣٦٢٠.
 *
 * **مش بنخمّن من الحقول** (نفس النوع/الإجمالي/اليوم كان بيدمج مرتجعين حقيقيين متساويين في نفس اليوم،
 * وده يخفي مديونية على حساب حقيقي). اللي بيتربط هنا هو **إقرار المزامنة** اللي البرنامج بيكتبه
 * بنفسه: لحظة ما الطابور يقول «المستند وصل»، بنسجّل «المعرّف المحلي ده بقى المستند ده على السيرفر».
 *
 * قراءة بس من ناحية الحساب: الخريطة دي بتقول للحساب إن الاتنين مستند واحد.
 */
const KEY = (userId: string) => `sync-ids-v1:${userId}`;

let cache: Record<string, string> = {};

function store(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** بيقرا الخريطة من الجهاز لمرة واحدة عند الفتح. */
export function loadSyncIds(userId: string | null | undefined): void {
  if (!userId) return;
  try {
    const raw = store()?.getItem(KEY(userId));
    const parsed = raw ? (JSON.parse(raw) as unknown) : {};
    cache = parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    cache = {};
  }
}

/** معرّف السيرفر لمستند اتولد على الجهاز، أو نفس المعرّف لو مفيش إقرار. */
export function serverIdOf(id: string | null | undefined): string | null {
  if (!id) return null;
  return cache[id] ?? id;
}

/** إقرار المزامنة: المستند اللي كان معرّفه `localId` بقى على السيرفر بمعرّف `serverId`. */
export function noteSyncId(userId: string | null | undefined, localId: string | null | undefined, serverId: string | null | undefined): void {
  if (!userId || !localId || !serverId || localId === serverId) return;
  cache = { ...cache, [localId]: serverId };
  try {
    store()?.setItem(KEY(userId), JSON.stringify(cache));
  } catch {
    /* الذاكرة كافية للجلسة دي */
  }
}

/** للاختبارات: تثبيت الخريطة من غير تخزين. */
export function setSyncIdsForTests(map: Record<string, string>): void {
  cache = { ...map };
}
