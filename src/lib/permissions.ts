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

/**
 * **الاستيراد اللي كان ناقص** (٢٨ ديسمبر ٢٠٢٦، خط الـconsole من البوابة:
 * `ReferenceError: devicePermissionDefault is not defined`). `permissionDefault` هنا بقت بتفوّض
 * للقاعدة اللي في `permissions-device.ts` (٢٥ ديسمبر) — والاستيراد ما اتكتبش، فالدالة كانت بتتنادى
 * وهي مش موجودة، وشاشة الصلاحيات كلها تموت بـ«تعذر تحميل الصفحة» قبل ما ترسم أي حاجة.
 *
 * الاسم هنا مش `permissionDefault` عشان ما يتعارضش مع الدالة المصدَّرة من الملف ده.
 */
import { permissionDefault as permissionDefaultOnDevice } from "./permissions-device";

/**
 * **أربعة أدوار** (٢٥ ديسمبر ٢٠٢٦، قرار مينا): مالك · مدير · مشرف · مندوب.
 * «المشرف» كان في الكلام بس — صفر ذكر في الكود، والشاشة كانت بتعمل عمودين.
 */
export type Role = "owner" | "manager" | "supervisor" | "rep";

/** الدور زي ما هو في القاعدة، وأي حاجة غريبة أو مجهولة بتتعامل كأقل صلاحية (مندوب). */
export function roleOf(value: string | null | undefined): Role {
  return value === "owner" || value === "manager" || value === "supervisor" || value === "rep" ? value : "rep";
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
  /**
   * **المشرف مش مدير** (٢٥ ديسمبر ٢٠٢٦، قرار مينا): بيشوف المناديب **المتعيّنين عليه** وشغلهم،
   * مش الشركة كلها. `seeAllDocuments` مقفولة له، و`seeRepReports` مفتوحة — والتصفية على مناديبه.
   */
  const supervisor = role === "supervisor";
  return {
    manageTeam: role === "owner",
    manageCompany: admin,
    seeAllDocuments: admin,
    seeRepReports: admin || supervisor,
    setTargets: role === "owner",
    seeCompanyBalances: admin || supervisor,
  };
}

/**
 * تغيير دور: المالك بس، وما بيلمسش صاحب الحساب، وما بيتعملش مالك تاني بالطريقة دي (الملكية بتتنقل).
 * الترقية للمدير والتخفيض لمندوب هي اللي متاحة.
 */
export function canChangeRole(actor: Role, target: Role, next: Role): boolean {
  if (actor !== "owner") return false;
  if (target === "owner" || next === "owner") return false;
  return next === "manager" || next === "supervisor" || next === "rep";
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

/**
 * المفاتيح العشرين اللي المالك بيوزّعها على الأدوار والمستخدمين.
 *
 * دي **نسخة الجهاز** من `permission_keys()` في القاعدة (ميجريشن
 * `20261219220000_user_permissions.sql`): نفس المفاتيح، ونفس الأسماء العربية، ونفس الترتيب.
 * الشاشة بتقرا القاعدة الأول (عشان لو القاعدة زوّدت مفتاح تظهر من غير تحديث للتطبيق)، وبترجع
 * للقايمة دي لما تكون أوفلاين. الاختبار `permission-keys.test.ts` بيقارن الاتنين حرف بحرف، فأي
 * مفتاح يتغيّر في ناحية ويفضل في التانية بيتفشل قبل ما يوصل.
 */
export const PERMISSION_KEYS = [
  { key: "suppliers", label: "الموردين", sort: 10 },
  { key: "purchase_cost", label: "أسعار الشراء والتكلفة", sort: 20 },
  { key: "profits", label: "الأرباح", sort: 30 },
  { key: "reports", label: "التقارير", sort: 40 },
  { key: "other_reps_invoices", label: "فواتير المناديب التانيين", sort: 50 },
  { key: "party_balances", label: "أرصدة العملاء", sort: 60 },
  { key: "invoice_edit_delete", label: "تعديل وحذف الفواتير", sort: 70 },
  { key: "backup", label: "النسخ الاحتياطي والاستعادة", sort: 80 },
  { key: "users", label: "إدارة المستخدمين", sort: 90 },
  { key: "price_lists", label: "قوائم الأسعار", sort: 100 },
  { key: "cheques", label: "الشيكات", sort: 110 },
  { key: "expenses", label: "المصروفات", sort: 120 },
  { key: "customers", label: "العملاء", sort: 130 },
  { key: "products", label: "الأصناف", sort: 140 },
  { key: "stock", label: "المخزون", sort: 150 },
  { key: "orders", label: "الطلبات", sort: 160 },
  { key: "visits", label: "الزيارات", sort: 170 },
  { key: "collections", label: "التحصيلات", sort: 180 },
  { key: "settings", label: "الإعدادات", sort: 190 },
  { key: "activations", label: "طلبات التفعيل", sort: 200 },
  /**
   * **فواتير الشراء** (مينا، ٢٣ ديسمبر ٢٠٢٦): «المندوب والمشرف مايشوفوش أي حاجة تخص الموردين ولا
   * فواتير الشراء». الموردين كان لهم مفتاح، وفواتير الشراء ما كانش لهم — فكانت بتظهر للمندوب من
   * شاشة الفواتير والتقارير. المفتاح ده بند في الكشف، وصاحب الحساب بيفتحه لمين يشاء.
   */
  { key: "purchase_invoices", label: "فواتير الشراء", sort: 210 },
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number]["key"];

/** المفاتيح بالترتيب، للنداءات اللي بتاخد قايمة (زي `can()` لكل مفتاح). */
export const PERMISSION_KEY_LIST: PermissionKey[] = PERMISSION_KEYS.map((k) => k.key);

/** المفتاح ده مفتاح صلاحية معروف؟ أي حاجة غريبة بترجع false. */
export function isPermissionKey(value: string | null | undefined): value is PermissionKey {
  return !!value && PERMISSION_KEYS.some((k) => k.key === value);
}

/** الاسم العربي اللي المالك بيقراه. مفتاح مش معروف بيتكتب زي ما هو بدل ما يختفي من الشاشة. */
export function permissionLabel(key: string): string {
  return PERMISSION_KEYS.find((k) => k.key === key)?.label ?? key;
}

/**
 * الافتراضي لكل مفتاح لكل دور — **نفس `permission_default()` في القاعدة بالحرف**.
 *
 * المالك دايماً كل حاجة. المندوب مقفول له الموردين وتكلفة الشراء، والباقي مفتوح. المدير زيه زي
 * المالك في الافتراضي. الصف المكتوب في `role_permissions` بيغلب الافتراضي ده، والصف المكتوب في
 * `user_permissions` بيغلب الاتنين — الترتيب ده هو نفسه اللي في `can()`.
 */
export function permissionDefault(role: Role, key: PermissionKey): boolean {
  /**
   * **مصدر واحد للافتراضي** (٢٥ ديسمبر ٢٠٢٦): كان فيه نسختين من الدالة دي — واحدة هنا وواحدة في
   * `permissions-device.ts` — وكل واحدة بتقرا من مكان. ده نفس عيب «مصدرين لنفس الرقم»: تعدّل واحدة
   * وتنسى التانية، فالشاشة تقول حاجة والقفل يقول حاجة. القاعدة بقت في `permissions-device.ts` بس،
   * والدالة دي بتفوّض لها.
   */
  return permissionDefaultOnDevice(role, key);
}

/** خريطة كاملة (٢٠ مفتاح) بقيمة واحدة لكل مفتاح — اللي الشاشة بتشتغل عليه. */
export type PermissionMap = Record<PermissionKey, boolean>;

/** خريطة فاضية = الافتراضي بتاع الدور. */
export function defaultPermissionMap(role: Role): PermissionMap {
  const map = {} as PermissionMap;
  for (const k of PERMISSION_KEYS) map[k.key] = permissionDefault(role, k.key);
  return map;
}

/** اسم الدور بالعربي — نفس الأسماء اللي في شاشة الفريق. */
export const ROLE_LABEL: Record<Role, string> = { owner: "المالك", manager: "مدير", rep: "مندوب" };
