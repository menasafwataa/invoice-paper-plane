import { supabase } from "@/integrations/supabase/client";

/**
 * **بوابة التنزيل: إيه اللي ينزل على جهاز كل دور.**
 *
 * القفل في القاعدة (`can()`)، والجهاز بيسأل مرة وينزّل الإجابة: المستخدم المقطوع عن الشبكة لازم
 * يعرف يقفل شاشة وهو أوفلاين كمان، وإلا أول ما النت يقطع يرجع يشوف حاجة اتقفلت عنه.
 *
 * المقفول **ما ينزلش أصلًا**: قايمة الموردين وتكلفة الشراء مش بتتنزّل على جهاز مندوب، فمفيش نسخة
 * منها على الجهاز تتقري بعدين. أي بيانات موجودة خلاص من نسخة قديمة **ما بتتمسحش** — بتتشال من
 * العرض بس (قرار مينا: قفل، مش مسح).
 */
const KEY = (uid: string) => `permissions-v1:${uid}`;

export type PermissionMap = Record<string, boolean>;

/** آخر إجابة من السيرفر، أو null لو ما سألناش بعد. */
export function cachedPermissions(userId: string): PermissionMap | null {
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as PermissionMap) : null;
  } catch {
    return null;
  }
}

export function storePermissions(userId: string, map: PermissionMap): void {
  try {
    localStorage.setItem(KEY(userId), JSON.stringify(map));
  } catch {
    /* التخزين مقفول: البوابة بتفضل على الافتراضي */
  }
}

/**
 * هل المستخدم يقدر على المفتاح ده؟
 *
 * بلا إجابة محفوظة: **مقفول** (`false`) — الأصل إن اللي ما نعرفهوش ما يتنزّلش. المالك دايماً `true`.
 */
export function allowsOnDevice(userId: string | null, key: string, isOwner = false): boolean {
  if (isOwner) return true;
  if (!userId) return false;
  const map = cachedPermissions(userId);
  if (!map) return false;
  return map[key] === true;
}

/** بيسأل السيرفر مرة ويحفظ الإجابة. فشل الشبكة ما بيمسحش اللي محفوظ. */
export async function refreshPermissions(userId: string): Promise<PermissionMap | null> {
  try {
    const { data, error } = await supabase.rpc("my_permissions" as never);
    if (error) return cachedPermissions(userId);
    const rows = (data ?? []) as Array<{ permission_key: string; allowed: boolean }>;
    if (!Array.isArray(rows) || rows.length === 0) return cachedPermissions(userId);
    const map: PermissionMap = {};
    for (const r of rows) map[r.permission_key] = !!r.allowed;
    storePermissions(userId, map);
    return map;
  } catch {
    return cachedPermissions(userId);
  }
}
