import { round2 } from "./format";

/**
 * **رصيد الطرف المخزّن على الجهاز** (٢٨ ديسمبر ٢٠٢٦).
 *
 * زي `due_amount` عند تطبيق «احفظ الفواتير والحسابات»: رصيد العميل/المورد بيتخزن، وبيتحدّث في نفس
 * الحفظة اللي بتكتب الفاتورة (زيادة/تعديل/حذف)، بدل ما يتحسب من الأول في كل شاشة.
 *
 * ليه مخزن على الجهاز مش عمود في السيرفر: جداول العملاء والموردين على السيرفر مالهاش العمود ده،
 * وإضافة عمود محتاجة ميجريشن (والقاعدة إن السكيما بتتغيّر من Lovable). البرنامج محلي بالكامل،
 * فالمخزن ده هو «صف الطرف» اللي الشاشات بتقراه — ولو العمود اتضاف بعدين، الكتابة تتحوّل عليه من
 * مكان واحد (الدالتين تحت).
 *
 * الفاتورة القديمة اللي مالهاش بلوك ما بتتكتبش هنا: الرصيد المخزّن بيتغيّر بالفرق (`adjust`) أو
 * بالقيمة الحقيقية وقت الحفظ (`remember`)، ومفيش أي رقم بيتكتب في صف قديم.
 */
const key = (uid: string) => `stored-balance-v1:${uid}`;

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("stored-balance-change"));
}

function write(uid: string, map: Map<string, number>): void {
  try {
    store()?.setItem(key(uid), JSON.stringify(Object.fromEntries(map)));
  } catch {
    /* التخزين رفض: الشاشات هتقرا الحساب الحقيقي زي الأول */
  }
  announce();
}

/** أرصدة كل الأطراف المخزّنة على الجهاز. */
export function readStoredBalances(uid: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!uid) return out;
  try {
    const raw = store()?.getItem(key(uid));
    const obj = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const [id, value] of Object.entries(obj)) {
      const n = Number(value);
      if (id && Number.isFinite(n)) out.set(id, round2(n));
    }
  } catch {
    /* قيمة قديمة بايظة: بنبدأ من فاضي */
  }
  return out;
}

/** رصيد الطرف المخزّن، أو `null` لما ما اتخزنش لسه (يعني: احسبه لحظيًا زي الأول). */
export function storedBalanceOf(uid: string, partyId: string | null | undefined): number | null {
  if (!uid || !partyId) return null;
  const map = readStoredBalances(uid);
  return map.has(partyId) ? (map.get(partyId) as number) : null;
}

/** الحفظة كتبت الرصيد: القيمة اللي اتحسبت في اللحظة دي هي المخزّنة. */
export function rememberStoredBalance(
  uid: string | null | undefined,
  partyId: string | null | undefined,
  balance: number | null | undefined,
): void {
  if (!uid || !partyId) return;
  const n = Number(balance);
  if (!Number.isFinite(n)) return;
  const map = readStoredBalances(uid);
  map.set(partyId, round2(n));
  write(uid, map);
}

/**
 * السلسلة اتظبطت بالفرق (تعديل أو حذف): الرصيد المخزّن بيتحرّك بنفس الفرق.
 *
 * `null` لما ما يكونش فيه رصيد مخزّن للطرف — ما بنخترعش رقم من الصفر.
 */
export function adjustStoredBalance(
  uid: string | null | undefined,
  partyId: string | null | undefined,
  delta: number,
): number | null {
  if (!uid || !partyId) return null;
  const map = readStoredBalances(uid);
  const current = map.get(partyId);
  if (current === undefined) return null;
  const next = round2(current + (Number(delta) || 0));
  map.set(partyId, next);
  write(uid, map);
  return next;
}

/** نسخة القيمة قبل التعديل — للحفظة الواحدة اللي بترجع لو الكتابة فشلت. */
export function restoreStoredBalances(uid: string, snapshot: Map<string, number>): void {
  if (!uid) return;
  write(uid, new Map(snapshot));
}
