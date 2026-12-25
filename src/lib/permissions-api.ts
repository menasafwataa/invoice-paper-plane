/**
 * الصلاحيات: القراءة والكتابة على السيرفر، والكاش اللي الشاشة بتقرا منه أوفلاين.
 *
 * السيرفر هو الحكم (`can()` + RLS). اللي هنا بيعمل حاجتين:
 *  ١) بينزّل حكم `my_permissions()` مرة ويحفظه على الجهاز، فالبوابات تقفل صح من غير شبكة.
 *  ٢) بيكتب قرارات صاحب الحساب في `role_permissions` / `user_permissions`، وبيقلّب `is_active`
 *     لقفل حساب وفتحه.
 *
 * **مفيش طابور أوفلاين هنا بقصد**: `write-queue.ts` مالوش op للصلاحيات، ومحاولة تحفظ صلاحية
 * «هتتبعت لما النت يرجع» أسوأ من إنك تقول «محتاج نت»: صاحب الحساب يفتكر إنه قفل مندوب والمندوب
 * لسه شغال. كل كتابة هنا بترمي الخطأ، والشاشة بتقوله.
 */
import { supabase } from "@/integrations/supabase/client";
import { isLocalSession, storedUserId } from "./auth-session";
import { roleOf, type Role } from "./permissions";
import { roleOnDevice } from "./rep-scope";
import {
import { readRoleStamp } from "./role-scope";
  permissionState,
  type PermissionCache,
  type PermissionState,
} from "./permissions-device";

const KEY = (userId: string) => `perms-v1:${userId}`;

let memo: { uid: string; cache: PermissionCache | null } | null = null;

/** الكاش اللي على الجهاز، أو null لو ما نزلش. */
export function readPermissionCache(userId: string | null | undefined): PermissionCache | null {
  if (!userId || typeof localStorage === "undefined") return null;
  if (memo && memo.uid === userId) return memo.cache;
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) {
      memo = { uid: userId, cache: null };
      return null;
    }
    const v = JSON.parse(raw) as PermissionCache;
    if (!v || typeof v !== "object" || typeof v.rows !== "object") return null;
    const cache: PermissionCache = {
      companyId: String(v.companyId ?? ""),
      at: Number(v.at) || 0,
      rows: Object.fromEntries(
        Object.entries(v.rows ?? {}).filter(([, value]) => typeof value === "boolean"),
      ) as PermissionCache["rows"],
    };
    memo = { uid: userId, cache };
    return cache;
  } catch {
    return null;
  }
}

export function writePermissionCache(userId: string, cache: PermissionCache): void {
  memo = { uid: userId, cache };
  try {
    localStorage.setItem(KEY(userId), JSON.stringify(cache));
  } catch {
    // مساحة مش متاحة: البوابات بترجع لافتراضي الدور، والسيرفر لسه بيمنع.
  }
}

/** بينسى الكاش (خروج من الحساب، أو حساب اتقفل): الحساب اللي بعده ما يورثش صلاحيات اللي قبله. */
export function forgetPermissionCache(userId?: string | null): void {
  memo = null;
  if (!userId || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(KEY(userId));
  } catch {
    // مفيش حاجة متخزنة.
  }
}

/** الدور اللي على الجهاز، أو null لو لسه ما اتعرفش. */
function deviceRole(userId: string | null): Role | null {
  const role = roleOnDevice(userId);
  return role ? roleOf(role) : null;
}

/** حكم صلاحية واحدة على الجهاز: مسموح / مقفول / لسه ما نزلتش. */
export function permissionStateOnDevice(
  userId: string | null | undefined,
  key: string,
): PermissionState {
  /**
   * **اللي عمل حسابه على الجهاز ده هو مالكه** (٢٣ ديسمبر ٢٠٢٦، المراجع ٢٦١).
   *
   * المستخدم المحلي (`local-…`) مالوش صف على السيرفر ولا دور ينزل منه، فكل مفتاح كان بيرجع
   * «مش معروف» ⇒ المخزون والحسابات والتقارير والإعدادات كلهم مقفولين بـ«الصلاحيات لسه ما نزلتش».
   * يعني واحد نزّل البرنامج من أمازون وماعندوش نت مش قادر يعمل صنف ولا عميل — وعد «شغال من غير
   * نت» بيتضرب في نصه. صلاحيات المالك بتتولّد على الجهاز، مش تتنزّل.
   */
  if (isLocalSession(userId)) return "allowed";
  if (!userId) return "unknown";
  return permissionState(readPermissionCache(userId), deviceRole(userId), key);
}

/** نفس الحكم بس boolean — للشاشات اللي محتاجة «مفتوح/مقفول» بس. */
export function permissionAllowedOnDevice(userId: string | null | undefined, key: string): boolean {
  return permissionStateOnDevice(userId, key) === "allowed";
}

/** حكم صلاحية لصاحب الجهاز الحالي (بيقرا معرّف المستخدم من الجلسة). */
export function myPermissionState(key: string): PermissionState {
  return permissionStateOnDevice(storedUserId(), key);
}

export function myPermissionAllowed(key: string): boolean {
  return myPermissionState(key) === "allowed";
}

/** قراءة/كتابة على الجداول اللي مش في الأنواع المولّدة. */
const fromAny = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

/**
 * ينزّل حكم `my_permissions()` ويحفظه على الجهاز.
 *
 * لو الدالة مش موجودة على القاعدة (ميجريشن لسه ما نزلش) بنقرا صفوف المستخدم نفسه — القراءة دي
 * مسموحة له بسياسة `user_permissions`. النتيجة في الحالتين **أقل** من الحقيقة مش أكتر: أي مفتاح
 * مالوش صف بيرجع لافتراضي الدور في `permissionState`، مش لـ«مسموح».
 */
export async function refreshMyPermissions(
  userId: string,
  companyId: string,
): Promise<PermissionCache> {
  const rows: Record<string, boolean> = {};
  const rpc = await supabase.rpc("my_permissions" as never);
  const answer = rpc.data as Array<{ permission_key?: string; allowed?: boolean }> | null;
  if (!rpc.error && Array.isArray(answer)) {
    for (const row of answer) {
      const key = String(row?.permission_key ?? "");
      if (key && typeof row?.allowed === "boolean") rows[key] = row.allowed;
    }
  } else {
    const { data, error } = await fromAny("user_permissions")
      .select("permission_key, allowed")
      .eq("user_id", userId);
    if (error) throw error;
    for (const row of (data ?? []) as Array<{ permission_key?: string; allowed?: boolean }>) {
      const key = String(row?.permission_key ?? "");
      if (key && typeof row?.allowed === "boolean") rows[key] = row.allowed;
    }
  }
  /**
   * **الدور بيتكتب جوه الكاش** (٢٥ ديسمبر ٢٠٢٦): من غيره `permissionState` ما تعرفش الكاش ده اتعمل
   * لأي دور، فما تقدرش تتجاهله لما الدور يتغيّر — والحماية تبقى ميتة. ده كان الثغرة في أول محاولة.
   */
  const cache: PermissionCache = { companyId, at: Date.now(), role: readRoleStamp(userId)?.role ?? null, rows };
  writePermissionCache(userId, cache);
  return cache;
}

export interface CompanyPermissions {
  /** صفوف الأدوار: `role:key` → allowed. */
  roles: Record<string, boolean>;
  /** صفوف الأشخاص: `userId:key` → allowed. */
  users: Record<string, boolean>;
}

/**
 * كل صفوف صلاحيات الشركة — للمالك بس (سياسات الجدولين بتسمح له). غيره بياخد خطأ، والشاشة بتقول
 * إن الشاشة دي لصاحب الحساب.
 */
export async function fetchCompanyPermissions(companyId: string): Promise<CompanyPermissions> {
  const [rolesRes, usersRes] = await Promise.all([
    fromAny("role_permissions").select("role, permission_key, allowed").eq("company_id", companyId),
    fromAny("user_permissions").select("user_id, permission_key, allowed").eq("company_id", companyId),
  ]);
  if (rolesRes.error) throw rolesRes.error;
  if (usersRes.error) throw usersRes.error;
  const roles: Record<string, boolean> = {};
  for (const row of (rolesRes.data ?? []) as Array<{ role: string; permission_key: string; allowed: boolean }>) {
    roles[`${row.role}:${row.permission_key}`] = row.allowed === true;
  }
  const users: Record<string, boolean> = {};
  for (const row of (usersRes.data ?? []) as Array<{ user_id: string; permission_key: string; allowed: boolean }>) {
    users[`${row.user_id}:${row.permission_key}`] = row.allowed === true;
  }
  return { roles, users };
}

/** صلاحية دور: صف واحد، بيتكتب أو بيتغيّر. */
export async function saveRolePermission(
  companyId: string,
  role: "manager" | "rep",
  key: string,
  allowed: boolean,
): Promise<void> {
  const { error } = await fromAny("role_permissions").upsert(
    { company_id: companyId, role, permission_key: key, allowed },
    { onConflict: "company_id,role,permission_key" },
  );
  if (error) throw error;
}

/** صلاحية شخص: صف واحد بيسبق صلاحية الدور بتاعه. */
export async function saveUserPermission(
  companyId: string,
  userId: string,
  key: string,
  allowed: boolean,
): Promise<void> {
  const { error } = await fromAny("user_permissions").upsert(
    { company_id: companyId, user_id: userId, permission_key: key, allowed },
    { onConflict: "company_id,user_id,permission_key" },
  );
  if (error) throw error;
}

/** بيمسح استثناءات شخص عشان يرجع لصلاحيات دوره بالحرف (زر «امسح استثناءاته»). */
export async function clearUserPermissions(companyId: string, userId: string): Promise<void> {
  const { error } = await fromAny("user_permissions")
    .delete()
    .eq("company_id", companyId)
    .eq("user_id", userId);
  if (error) throw error;
}

/**
 * قفل حساب عضو وفتحه. القاعدة بتمنع قفل المالك (`guard_member_active`)، والمالك بس بيقدر —
 * فالرفض بييجي من السيرفر لو حد تاني حاول، والشاشة بتعرض السبب.
 */
export async function setMemberActive(userId: string, active: boolean): Promise<void> {
  const { data, error } = await fromAny("company_members")
    .update({ is_active: active })
    .eq("user_id", userId)
    .select("user_id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) {
    throw new Error("الحساب ما اتغيّرش — يمكن مش من حقك تقفله أو إنه مش في شركتك.");
  }
}
