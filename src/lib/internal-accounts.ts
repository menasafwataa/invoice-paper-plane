import { storedUserId } from "./auth-session";

/**
 * **الحسابات الداخلية بتتعلم، مش بتتخمّن من الاسم** (٢٩ ديسمبر ٢٠٢٦، مينا).
 *
 * كان فيه تخمين بالاسم (`INTERNAL_WORDS` في `receivables.ts`: «مينا»/«العربية»/«المحفظة»/«كرتونة»).
 * ده بيصيب عميل حقيقي اسمه فيه كلمة منهم، وبيغفل «نقدي»، ومش بيقول **نوع** الحساب. مينا وصّف الأربعة
 * بنفسه: «مينا» حسابه الشخصي (مسحوبات المالك) · «المحفظه» محفظة الشركة · «جرد العربية» حساب الجرد ·
 * «نقدي» طرف وهمي للبيع النقدي.
 *
 * التصنيف بيتخزن **على الجهاز** في `localStorage` (نفس مكان إعدادات القفل في `settings-fallback.ts`):
 * صفر تغيير في الـschema، صفر كتابة على جدول الأطراف، والصف نفسه ما بيتلمسش. الحساب الداخلي بيفضل
 * في كشفه وحركته، وبيتشال من مديونية العملاء وأكبر موردين وأعمار الديون.
 */
export type InternalKind = "owner" | "wallet" | "stocktake" | "cash";

export const INTERNAL_KIND_LABEL: Record<InternalKind, string> = {
  owner: "مالك",
  wallet: "محفظة",
  stocktake: "جرد",
  cash: "نقدي",
};

const KEY = "internal-accounts-v1";

const keyFor = (userId: string) => `${KEY}:${userId}`;

export function readInternalAccounts(userId: string | null | undefined): Record<string, InternalKind> {
  if (!userId || typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, InternalKind> = {};
    for (const [id, kind] of Object.entries(parsed as Record<string, unknown>)) {
      if (kind === "owner" || kind === "wallet" || kind === "stocktake" || kind === "cash") out[id] = kind;
    }
    return out;
  } catch {
    return {};
  }
}

/** بترجّع الخريطة الجديدة بعد التغيير. `null` معناه «شيل التصنيف» (يرجع عميل/مورد عادي). */
export function writeInternalKind(
  userId: string | null | undefined,
  partyId: string,
  kind: InternalKind | null,
): Record<string, InternalKind> {
  const current = readInternalAccounts(userId);
  if (kind) current[partyId] = kind;
  else delete current[partyId];
  if (userId && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(keyFor(userId), JSON.stringify(current));
    } catch {
      /* جهاز ما بيكتبش: التصنيف يفضل في الذاكرة للجلسة */
    }
  }
  return current;
}

/** معرّفات الحسابات الداخلية للجهاز الحالي. */
export function internalIdsFor(userId: string | null | undefined = storedUserId()): Set<string> {
  return new Set(Object.keys(readInternalAccounts(userId)));
}
