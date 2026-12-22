/**
 * شاشة الصلاحيات: قراءة وكتابة الصلاحيات، والسؤال عن صلاحية واحدة.
 *
 * القاعدة هي الحكم (ميجريشنات ٢١–٢٣ ديسمبر): `role_permissions` للأدوار، و`user_permissions`
 * للمستخدم بعينه، و`can()` هي اللي كل سياسة بتسألها. الملف ده **مش** بيحكم هو: بيقرا ويكتب،
 * وبيسأل `can()` عن الصلاحية الفعلية للمستخدم اللي على الجهاز.
 *
 * حاجتين مهمين:
 *  ١. **الترتيب واحد في كل حتة**: صف المستخدم ← صف الدور ← الافتراضي (`permission_default`).
 *     الدوال هنا بتعمل نفس الترتيب ده، والاختبار بيقارنها بالـSQL.
 *  ٢. **الأوفلاين**: الشاشة بتقرا آخر إجابة محفوظة على الجهاز، عشان تفتح وتقول الصلاحيات اللي
 *     معروفة بدل ما تفضل على سبينر. الحفظ (تغيير صلاحية) محتاج نت: القفل في السيرفر، وحفظ
 *     «اتعمل» وهو ما اتعملش هو أسوأ من رسالة صريحة.
 */
import { supabase } from "@/integrations/supabase/client";
import { featureUnlocked } from "./license";
import { storedUserId } from "./auth-session";
import {
  PERMISSION_KEYS,
  PERMISSION_KEY_LIST,
  permissionDefault,
  type PermissionKey,
  type PermissionMap,
} from "./permissions";

/** الجداول دي مش في الأنواع المولّدة، فبنقراها بالشكل ده (نفس أسلوب `data.ts`). */
const anyFrom = (table: string) => (supabase.from as unknown as (t: string) => any)(table);

export type StaffRole = "manager" | "rep";

export interface PermissionKeyRow {
  key: string;
  label: string;
  sort: number;
}

export interface RolePermissionRow {
  role: StaffRole;
  permission_key: string;
  allowed: boolean;
}

export interface UserPermissionRow {
  user_id: string;
  permission_key: string;
  allowed: boolean;
}

/** قايمة المفاتيح من القاعدة — نفس اللي الشاشة بترسمه، عشان مفتاح جديد يظهر من غير تحديث. */
export async function loadPermissionKeys(): Promise<PermissionKeyRow[]> {
  const { data, error } = await supabase.rpc("permission_keys" as never);
  if (error) throw error;
  const rows = (data ?? []) as PermissionKeyRow[];
  return rows
    .filter((r) => typeof r?.key === "string")
    .map((r) => ({ key: String(r.key), label: String(r.label ?? r.key), sort: Number(r.sort) || 0 }))
    .sort((a, b) => a.sort - b.sort);
}

/** صفوف صلاحيات الأدوار اللي المالك كتبها (اللي مش مكتوب = الافتراضي). */
export async function loadRolePermissions(): Promise<RolePermissionRow[]> {
  const { data, error } = await anyFrom("role_permissions").select("role, permission_key, allowed");
  if (error) throw error;
  return ((data ?? []) as RolePermissionRow[]).filter(
    (r) => (r.role === "manager" || r.role === "rep") && typeof r.permission_key === "string",
  );
}

/** الصلاحيات الفردية لكل المستخدمين في الشركة (المالك بيقراها كلها؛ غيره بيقرا صفه هو). */
export async function loadUserPermissions(): Promise<UserPermissionRow[]> {
  const { data, error } = await anyFrom("user_permissions").select("user_id, permission_key, allowed");
  if (error) throw error;
  return ((data ?? []) as UserPermissionRow[]).filter((r) => typeof r.permission_key === "string");
}

/**
 * صلاحيات الدور الفعلية: الصف المكتوب، وإلا الافتراضي.
 * نفس ترتيب `can()` لما مفيش صف للمستخدم.
 */
export function roleBaseline(role: StaffRole, rows: readonly RolePermissionRow[]): PermissionMap {
  const map = {} as PermissionMap;
  for (const k of PERMISSION_KEY_LIST) {
    const row = rows.find((r) => r.role === role && r.permission_key === k);
    map[k] = row ? row.allowed === true : permissionDefault(role, k);
  }
  return map;
}

/**
 * صلاحيات المستخدم الفعلية: صفه هو، وإلا صف دوره، وإلا الافتراضي.
 * ده نفس الترتيب اللي `can()` بتمشي عليه، وبيتعرض في شاشة صلاحياته عشان المالك يشوف النتيجة
 * النهائية مش الصف لوحده.
 */
export function userBaseline(
  role: StaffRole,
  roleRows: readonly RolePermissionRow[],
  userRows: readonly UserPermissionRow[],
  userId: string,
): PermissionMap {
  const inherited = roleBaseline(role, roleRows);
  const map = {} as PermissionMap;
  for (const k of PERMISSION_KEY_LIST) {
    const own = userRows.find((r) => r.user_id === userId && r.permission_key === k);
    map[k] = own ? own.allowed === true : inherited[k];
  }
  return map;
}

/** المفاتيح اللي اتغيرت عن الأصل — دي بس اللي بتتكتب، عشان الباقي يفضل تابع للدور. */
export function changedKeys(values: PermissionMap, baseline: PermissionMap): PermissionKey[] {
  return PERMISSION_KEY_LIST.filter((k) => values[k] !== baseline[k]);
}

/** المفاتيح اللي المالك شالها أو حطها بنفسه (فرقها عن الدور) — تتعرض كـ«مخصص». */
export function overriddenKeys(values: PermissionMap, inherited: PermissionMap): PermissionKey[] {
  return changedKeys(values, inherited);
}

export async function saveRolePermissionRows(
  companyId: string,
  rows: Array<{ role: StaffRole; key: PermissionKey; allowed: boolean }>,
): Promise<number> {
  if (!rows.length) return 0;
  const { error } = await anyFrom("role_permissions").upsert(
    rows.map((r) => ({
      company_id: companyId,
      role: r.role,
      permission_key: r.key,
      allowed: r.allowed,
      updated_by: storedUserId(),
    })),
    { onConflict: "company_id,role,permission_key" },
  );
  if (error) throw error;
  return rows.length;
}

export async function saveUserPermissionRows(
  companyId: string,
  userId: string,
  rows: Array<{ key: PermissionKey; allowed: boolean }>,
): Promise<number> {
  if (!rows.length) return 0;
  const { error } = await anyFrom("user_permissions").upsert(
    rows.map((r) => ({
      company_id: companyId,
      user_id: userId,
      permission_key: r.key,
      allowed: r.allowed,
      updated_by: storedUserId(),
    })),
    { onConflict: "company_id,user_id,permission_key" },
  );
  if (error) throw error;
  return rows.length;
}

/** نسخة صلاحيات الدور لمستخدم جديد (الدالة في القاعدة: صف صريح لكل مفتاح). */
export async function seedUserPermissions(userId: string, role: StaffRole): Promise<number> {
  const { data, error } = await supabase.rpc("seed_user_permissions" as never, {
    p_user: userId,
    p_role: role,
  } as never);
  if (error) throw error;
  return Number(data ?? 0);
}

/** إيقاف/تشغيل حساب: القاعدة هي اللي بتمنع قفل المالك وقفل النفس (`guard_member_active`). */
export async function setMemberActive(userId: string, active: boolean): Promise<void> {
  const { data, error } = await anyFrom("company_members")
    .update({ is_active: active })
    .eq("user_id", userId)
    .select("user_id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new Error("no rows");
}

/** اسم العضو ودوره من شاشة الصلاحيات. تغيير الدور بيغيّر الصلاحيات الموروثة بس. */
export async function updateMember(
  userId: string,
  patch: { display_name?: string | null; role?: StaffRole },
): Promise<void> {
  const { data, error } = await anyFrom("company_members")
    .update(patch)
    .eq("user_id", userId)
    .select("user_id");
  if (error) throw error;
  if (!data || (data as unknown[]).length === 0) throw new Error("no rows");
}

// ---------------------------------------------------------------- can() على الجهاز

const CAN_CACHE_KEY = (userId: string) => `perm-can-v1:${userId}`;

export interface PermissionCache {
  at: number;
  map: Record<string, boolean>;
}

export function readPermissionCache(userId: string | null | undefined): PermissionCache | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(CAN_CACHE_KEY(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PermissionCache;
    if (!parsed || typeof parsed !== "object" || !parsed.map) return null;
    return { at: Number(parsed.at) || 0, map: parsed.map };
  } catch {
    return null;
  }
}

export function writePermissionCache(userId: string | null | undefined, map: Record<string, boolean>): void {
  if (!userId || typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(CAN_CACHE_KEY(userId), JSON.stringify({ at: Date.now(), map } satisfies PermissionCache));
  } catch {
    // مساحة مش متاحة: الشاشات هتسأل السيرفر كل مرة، ومفيش قفل غلط.
  }
}

/**
 * الصلاحيات الفعلية للمستخدم اللي على الجهاز، من `can()` نفسها — مش من نسخة تانية للحساب.
 * العشرين نداء صغيّرين مرة واحدة في الجلسة، والنتيجة بتتحفظ على الجهاز للأوفلاين.
 */
export async function loadMyPermissions(): Promise<Record<string, boolean>> {
  const uid = storedUserId();
  const results = await Promise.all(
    PERMISSION_KEY_LIST.map(async (key) => {
      const { data, error } = await supabase.rpc("can" as never, { p_key: key } as never);
      if (error) throw error;
      return [key, data === true] as const;
    }),
  );
  const map: Record<string, boolean> = {};
  for (const [key, allowed] of results) map[key] = allowed;
  writePermissionCache(uid, map);
  return map;
}

// ---------------------------------------------------------------- الدعوات (على المالك)

/**
 * «إضافة مستخدم» في البرنامج ده مش بيعمل حساب: الحساب بيتعمل على موبايل الشخص نفسه، وهو بينضم
 * بكود الانضمام. اللي المالك بيكتبه هنا هو **الاسم والدور والصلاحيات اللي هتتطبق عليه أول ما ينضم**،
 * وبتتحفظ على جهازه لحد ما الشخص ينضم (مفيش صف في `user_permissions` قبل ما يبقى فيه مستخدم).
 */
export interface PermissionInvite {
  id: string;
  name: string;
  role: StaffRole;
  perms: PermissionMap;
  at: number;
}

const INVITES_KEY = (companyId: string) => `perm-invites-v1:${companyId}`;

export function readInvites(companyId: string | null | undefined): PermissionInvite[] {
  if (!companyId || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(INVITES_KEY(companyId));
    if (!raw) return [];
    const list = JSON.parse(raw) as PermissionInvite[];
    return Array.isArray(list) ? list.filter((i) => i && typeof i.name === "string" && i.perms) : [];
  } catch {
    return [];
  }
}

export function writeInvites(companyId: string, list: PermissionInvite[]): void {
  try {
    localStorage.setItem(INVITES_KEY(companyId), JSON.stringify(list));
  } catch {
    // مش قادر أحفظ: الشاشة هتقول إن الدعوة ما اتحفظتش بدل ما تدّعي إنها اتحفظت.
  }
}

export function addInvite(companyId: string, invite: PermissionInvite): PermissionInvite[] {
  const next = [...readInvites(companyId).filter((i) => i.id !== invite.id), invite];
  writeInvites(companyId, next);
  return next;
}

export function removeInvite(companyId: string, id: string): PermissionInvite[] {
  const next = readInvites(companyId).filter((i) => i.id !== id);
  writeInvites(companyId, next);
  return next;
}

/** الاسم بعد التنضيف للمقارنة: مسافات زيادة وتشكيل عربي ما يفرقوش. */
export function normalizeName(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/[\u064B-\u0652\u0670]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * الدعوة دي هي الشخص ده؟ **اقتراح بس** — الشاشة بتعرضه للمالك يطبق أو لأ، ومش بتطبق لوحدها:
 * صف عضو جديد مش دليل إنه الشخص اللي المالك كتب اسمه.
 */
export function inviteMatchesMember(invite: PermissionInvite, member: { display_name?: string | null; role?: string | null }): boolean {
  if (invite.role !== member.role) return false;
  const a = normalizeName(invite.name);
  const b = normalizeName(member.display_name);
  return !!a && !!b && a === b;
}

/** تطبيق دعوة على عضو انضم: البذرة من الدور الأول، وبعدها اختيارات المالك. */
export async function applyInvite(
  companyId: string,
  invite: PermissionInvite,
  member: { user_id: string; role: StaffRole },
): Promise<void> {
  await seedUserPermissions(member.user_id, member.role);
  const roleRows = await loadRolePermissions();
  const baseline = roleBaseline(member.role, roleRows);
  const changed = changedKeys(invite.perms, baseline);
  await saveUserPermissionRows(
    companyId,
    member.user_id,
    changed.map((key) => ({ key, allowed: invite.perms[key] })),
  );
  removeInvite(companyId, invite.id);
}

/** المفاتيح المعروضة في الشاشة: القاعدة الأول، والقايمة المحلية لما تكون أوفلاين. */
export function keysForScreen(rows: PermissionKeyRow[] | undefined): Array<{ key: string; label: string }> {
  const list = rows && rows.length ? rows : PERMISSION_KEYS.map((k) => ({ key: k.key, label: k.label, sort: k.sort }));
  return list.map((r) => ({ key: String(r.key), label: String(r.label) }));
}

/**
 * **هل صاحب الشركة يقدر يضيف مستخدمين ويوزّع أكواد انضمام؟**
 *
 * «تعدد المستخدمين والمناديب» ميزة مدفوعة (٥٠ ج/شهر)، والقفل بيتحقق على الجهاز أوفلاين
 * (`license.ts` — كود موقّع مربوط بالجهاز، والخمس حالات بتمنع التزوير). القرار هنا في مكان واحد
 * عشان **كل مسارات الميزة** تسأل نفس السؤال.
 *
 * السبب (١٩ ديسمبر ٢٠٢٦): القفل كان موجود على `TeamSection` بس، و`permissions.tsx` كان مسار تاني
 * لنفس الميزة مفتوح على طول — المالك على حساب مجاني كان بيضيف مستخدم ويطلّع كود انضمام، والفريق
 * كله بيتجهّز بكود مش هيتقبل بعدين. **«الشاشة مقفولة» مش حماية لو فيه طريق تاني.**
 *
 * واللي مش بيتغيّر: **المندوب المدعو مش محتاج ترخيص على جهازه** — الدفع على صاحب الشركة، والميزة
 * بتشتغل أوفلاين زي باقي البرنامج.
 */
export function canManageTeam(): boolean {
  return featureUnlocked("multiUser");
}

/**
 * **الصلاحية اللي رجعت لافتراضي الدور بتتشال من الجدول** (٢٢ ديسمبر ٢٠٢٦).
 *
 * الحفظ كان بيكتب اللي اتغيّر عن افتراضي الدور بس، وما بيمسحش الصف القديم — فالمالك يقفل صلاحية
 * (ترجع لافتراضي الدور) والصف اللي كان مفتوحًا بيفضل، و`can()` تفضل تقول مسموح. الشاشة تقول
 * مقفولة والتنفيذ مفتوح.
 */
export async function clearUserPermissionRows(companyId: string, userId: string, keys: string[]): Promise<number> {
  const list = [...new Set(keys.filter(Boolean))];
  if (!list.length) return 0;
  const { error } = await anyFrom("user_permissions")
    .delete()
    .eq("company_id", companyId)
    .eq("user_id", userId)
    .in("permission_key", list);
  if (error) throw error;
  return list.length;
}
