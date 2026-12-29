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

/**
 * **القايمة الافتراضية اللي بتتشحن** (٢٩ ديسمبر ٢٠٢٦، قايمة الأب السبعة): حسابات مينا الداخلية
 * بمعرّفاتها من نسخته الحقيقية. بتتقفل وتتفتح من شاشة الإعدادات: المستخدم يعلّم أو يشيل العلامة،
 * واللي يتشال بيتكتب `"none"` فما يرجعش مع الافتراضي.
 *
 * السبب اللي خلّى «المحفظه» تفضل محسوبة: الكلمات القديمة فيها «المحفظة» بـة، والكارت «المحفظه» به.
 */
export const DEFAULT_INTERNAL_ACCOUNTS: Record<string, InternalKind> = {
  "d5eb2004-0be5-5bd8-ae31-e31d20465fd7": "owner", // مينا
  "f8b98be2-5e56-58d8-a4b9-bb590d7e08c1": "wallet", // المحفظه
  "6f50e746-225f-5ff9-830e-579f2737228f": "cash", // نقدي
  "da4fd475-b189-5ed8-8dd8-6b636c64ea41": "stocktake", // جرد العربية (مورد)
  "eff49c8d-d86e-547e-9844-2644856ef7c7": "wallet", // العربية (تحويلات)
  "eb27605c-2956-5d71-8d6a-98b5fe5d5496": "wallet", // كرتونة (تحويلات)
  "c4b4dd68-b8ef-5206-a106-fab978a4a3c2": "wallet", // جهاز العربية (تحويلات)
};

const KEY = "internal-accounts-v1";

const keyFor = (userId: string) => `${KEY}:${userId}`;

/** كل الحسابات الداخلية: الافتراضي المشحون + تعديلات المستخدم (واللي يتشال بيتكتب `"none"`). */
export function readInternalAccounts(userId: string | null | undefined): Record<string, InternalKind> {
  const stored = readStored(userId);
  const out: Record<string, InternalKind> = {};
  for (const [id, kind] of Object.entries(DEFAULT_INTERNAL_ACCOUNTS)) if (stored[id] !== ("none" as never)) out[id] = kind;
  for (const [id, kind] of Object.entries(stored)) {
    if (kind === "owner" || kind === "wallet" || kind === "stocktake" || kind === "cash") out[id] = kind;
  }
  return out;
}

function readStored(userId: string | null | undefined): Record<string, InternalKind | "none"> {
  if (!userId || typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, InternalKind | "none"> = {};
    for (const [id, kind] of Object.entries(parsed as Record<string, unknown>)) {
      if (kind === "owner" || kind === "wallet" || kind === "stocktake" || kind === "cash" || kind === "none") out[id] = kind;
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
  const current: Record<string, InternalKind | "none"> = { ...readStored(userId) };
  // `null` = المستخدم شال العلامة: بنكتب `"none"` عشان الحساب الافتراضي ما يرجعش لوحده.
  current[partyId] = kind ?? "none";
  if (userId && typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(keyFor(userId), JSON.stringify(current));
    } catch {
      /* جهاز ما بيكتبش: التصنيف يفضل في الذاكرة للجلسة */
    }
  }
  return readInternalAccounts(userId);
}

/** معرّفات الحسابات الداخلية للجهاز الحالي. */
export function internalIdsFor(userId: string | null | undefined = storedUserId()): Set<string> {
  return new Set(Object.keys(readInternalAccounts(userId)));
}
