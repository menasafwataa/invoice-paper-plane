/**
 * **كشف الصلاحيات** (مينا، ٢٣–٢٤ ديسمبر ٢٠٢٦: «كشف صلاحيات شامل كل حاجة في البرنامج كل حاجة»).
 *
 * الكشف بيجاوب سؤال واحد لكل شخص: الشاشة دي والأمر ده، **يفتح · يشوف بس · مقفول**؟
 *
 * - **يفتح**: الشاشة مفتوحة وجواه أمر واحد على الأقل بيشتغل.
 * - **يشوف بس**: الشاشة مفتوحة والقراءة شغالة، وكل الأوامر اللي جواها مقفولة — يشوف الأرقام وما
 *   يغيّرش حاجة.
 * - **مقفول**: الشاشة نفسها مقفولة، أو الأمر مقفول في شاشة مفتوحة.
 *
 * الحالة التالتة مشتقة من المفاتيح الموجودة، مش من عمود جديد في القاعدة: `role_permissions` و
 * `user_permissions` عندهم `allowed` بوليان بس، والافتراضي في `permissionDefault`. الشاشة اللي
 * مالهاش مفتاح (الفواتير، الرئيسية، كشف الحساب) مفتوحة للكل، والكشف بيقول كده صريح بدل ما يخبّيه.
 *
 * الدوال هنا نقيّة: صفوف داخلة، قرار خارجة — عشان تتختبر من غير شبكة ولا شاشة.
 */
import type { Role } from "./permissions";
import { permissionDefault } from "./permissions-device";

export type AccessState = "open" | "view" | "closed";

/** صفوف الصلاحيات زي ما هي في القاعدة: `role:key` و`userId:key`. */
export interface PermissionRows {
  roles: Record<string, boolean>;
  users: Record<string, boolean>;
}

export interface Person {
  userId: string;
  name: string;
  role: Role;
}

/**
 * حكم مفتاح لشخص: صفه هو، وبعده صف دوره، وبعده الافتراضي — نفس ترتيب `can()` في القاعدة.
 * المالك دايماً مفتوح، وما بيتقفلش من الكشف.
 */
/**
 * **دور أدنى ما يملكش حاجة مش عند اللي فوقه** (٢٦ ديسمبر ٢٠٢٦، قياس حي على vc367: المندوب عنده
 * «تعديل وحذف الفواتير» ✓ والمشرف ✗، ونفس الحالة في قوائم الأسعار والشيكات والتحصيلات).
 *
 * القاعدة بتتنفّذ عند القراءة، مش في القاعدة: أي مفتاح مقفول لدور أعلى **يتقفل للدور الأدنى**.
 * ده أضيق مش أوسع، فمفيش خطر إنه يفتح حاجة لحد. الترخيص الصريح لمستخدم بعينه (`user_permissions`)
 * بيفضل شغال زي ما هو — ده قرار المالك لحالة معيّنة، مش قاعدة دور.
 */
const ROLE_ORDER: Role[] = ["owner", "manager", "supervisor", "rep"];

function roleAllows(rows: PermissionRows, role: Role, key: string): boolean {
  if (role === "owner") return true;
  const byRole = rows.roles[`${role}:${key}`];
  if (typeof byRole === "boolean") return byRole;
  return permissionDefault(role, key);
}

/** أقرب دور أعلى (أو أكتر) مقفول عنده المفتاح ⇒ الدور ده مقفول عنده كمان. */
function blockedFromAbove(rows: PermissionRows, role: Role, key: string): boolean {
  const at = ROLE_ORDER.indexOf(role);
  if (at <= 0) return false;
  /**
   * **القرار المكتوب بيغلب الافتراضي، والافتراضي بيغلب الافتراضي** (٣١ ديسمبر ٢٠٢٦، قرار الوالد):
   * الافتراضي حاجة اتاختارت مرة للكل، والصف المكتوب هو المالك بيقرر لشركته — فقراره هو اللي
   * يحكم. لكن لما مفيش قرار على الناحية التحتانية، التسلسل زي ما هو: مندوب ما يعلاش فوق مشرف
   * لمجرد إن محدش كتب حاجة.
   *
   * قبل كده كان `!roleAllows(...)`: الافتراضي بتاع المشرف كان بيلغي منح صريح للمندوب، فالمالك
   * يفتح للمندوب تعديل الفاتورة ويطلع مقفول.
   */
  const lowerIsExplicit = typeof rows.roles[`${role}:${key}`] === "boolean";
  return ROLE_ORDER.slice(0, at).some((higher) => {
    const row = rows.roles[`${higher}:${key}`];
    if (typeof row === "boolean") return !row; // قرار مكتوب فوق بيحكم دايمًا
    if (lowerIsExplicit) return false; // منح صريح تحت ما يتلغيش بافتراضي فوق
    return !permissionDefault(higher, key); // افتراضي ضد افتراضي: التسلسل
  });
}

export function allowedFor(rows: PermissionRows, person: Person, key: string | null): boolean {
  if (!key) return true;
  if (person.role === "owner") return true;
  const own = rows.users[`${person.userId}:${key}`];
  if (typeof own === "boolean") return own;
  if (blockedFromAbove(rows, person.role, key)) return false;
  const byRole = rows.roles[`${person.role}:${key}`];
  if (typeof byRole === "boolean") return byRole;
  return permissionDefault(person.role, key);
}

/**
 * حالة شاشة لشخص: مفتاح الشاشة مقفول ⇒ مقفول. مفتوح وفيه أمر واحد مفتوح ⇒ يفتح.
 * مفتوح وكل أوامره مقفولة ⇒ يشوف بس. شاشة مالهاش أوامر مسجّلة ⇒ يفتح (مفيش حاجة تتقفل).
 */
export function screenState(rows: PermissionRows, person: Person, gate: string | null, commandKeys: Array<string | null>): AccessState {
  if (!allowedFor(rows, person, gate)) return "closed";
  if (!commandKeys.length) return "open";
  return commandKeys.some((k) => allowedFor(rows, person, k)) ? "open" : "view";
}

/**
 * حالة أمر: مفتوح ⇒ يفتح. مقفول والشاشة اللي جواه مفتوحة ⇒ يشوف بس (بيشوف الشاشة والأمر متقفل).
 * مقفول والشاشة مقفولة ⇒ مقفول.
 */
export function commandState(screen: AccessState, allowed: boolean): AccessState {
  if (allowed) return "open";
  return screen === "closed" ? "closed" : "view";
}

/** الاسم العربي للحالة — نفس التلات كلمات اللي مينا قالها. */
export const STATE_LABEL: Record<AccessState, string> = {
  open: "يفتح",
  view: "يشوف بس",
  closed: "مقفول",
};

/** كل الأوامر اللي بتظهر جوه شاشة، بترتيب الكشف. */
export function commandsOfScreen(screensOfCommand: Array<{ id: string; screens: string[] }>, screenId: string): string[] {
  return screensOfCommand.filter((c) => c.screens.includes(screenId)).map((c) => c.id);
}
