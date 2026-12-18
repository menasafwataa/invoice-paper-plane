/**
 * الصلاحيات: مالك / مدير / مندوب — ومين يشوف إيه.
 *
 * القاعدة اللي مينا قالها (١ ديسمبر) واتأكد منها: المندوب يشوف **فواتيره هو وتقاريره هو بس**،
 * والعملاء والأصناف مشتركة مع الشركة. المالك بيضيف ويشيل ويغيّر الأدوار.
 *
 * الملف ده **جدول الصلاحيات بس**: مين يقدر يعمل إيه، ومين يقدر يغيّر دور مين. فلترة الصفوف
 * (فواتير/سندات/مصاريف) مش هنا — هي في `rep-scope.ts`، وهي اللي بتشتغل على نسخة الجهاز.
 *
 * اللي هنا بيكمّلها: الدور بيتحفظ على الجهاز، ولما ينزل لمندوب نسخة الشركة اللي على الموبايل
 * بتتمسح (`role-scope.ts`) عشان ما تفضلش شايل شغل مش من حقه أوفلاين. الفلترة والمسح ما بيتعارضوش:
 * الفلترة بتشيل صفوف من القوايم، والمسح بيشيل النسخة القديمة كلها مرة واحدة.
 *
 * والدوال هنا نقيّة: دور داخلة، قرار خارجة.
 */

export type Role = "owner" | "manager" | "rep";

/** الدور زي ما هو في القاعدة، وأي حاجة غريبة أو مجهولة بتتعامل كأقل صلاحية (مندوب). */
export function roleOf(value: string | null | undefined): Role {
  return value === "owner" || value === "manager" || value === "rep" ? value : "rep";
}

export interface Capabilities {
  /** يضيف ويشيل أعضاء ويغيّر أدوارهم — المالك بس. */
  manageTeam: boolean;
  /** اسم الشركة وأكواد الانضمام — المالك والمدير. */
  manageCompany: boolean;
  /** يشوف فواتير وسندات ومصاريف الشركة كلها، مش اللي عملها هو بس. */
  seeAllDocuments: boolean;
  /** يشوف أداء وتسوية المناديب التانيين. */
  seeRepReports: boolean;
  /** يحط أهداف وعمولات — المالك بس. */
  setTargets: boolean;
  /** يشوف الأرصدة الافتتاحية للعملاء (رقم على صف العميل المشترك). */
  seeCompanyBalances: boolean;
}

export function capabilities(role: Role): Capabilities {
  const admin = role === "owner" || role === "manager";
  return {
    manageTeam: role === "owner",
    manageCompany: admin,
    seeAllDocuments: admin,
    seeRepReports: admin,
    setTargets: role === "owner",
    seeCompanyBalances: admin,
  };
}

/**
 * تغيير دور: المالك بس، وما بيلمسش صاحب الحساب، وما بيتعملش مالك تاني بالطريقة دي (الملكية بتتنقل).
 * الترقية للمدير والتخفيض لمندوب هي اللي متاحة.
 */
export function canChangeRole(actor: Role, target: Role, next: Role): boolean {
  if (actor !== "owner") return false;
  if (target === "owner" || next === "owner") return false;
  return next === "manager" || next === "rep";
}

/** إزالة عضو: المالك بس، وما بيشيلش نفسه. */
export function canRemoveMember(actor: Role, isSelf: boolean): boolean {
  return actor === "owner" && !isSelf;
}

/** سبب الرفض بالعربي، أو null لو مسموح — الشاشة بتقول السبب بدل ما الزرار يشتغل ولا حاجة تحصل. */
export function roleChangeRefusal(actor: Role, target: Role, next: Role): string | null {
  if (canChangeRole(actor, target, next)) return null;
  if (actor !== "owner") return "تغيير الأدوار لصاحب الحساب بس.";
  if (target === "owner" || next === "owner") return "الملكية بتتنقل من زر «نقل الملكية»، مش بتغيير الدور.";
  return "الدور المطلوب مش من الأدوار المتاحة.";
}
