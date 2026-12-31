/**
 * الصلاحيات على الجهاز: نفس مفاتيح القاعدة، ونفس الافتراضيات، و«مش معروف» مش تخمين.
 *
 * القاعدة عندها `permission_keys()` و`permission_default()` و`can()` (ميجريشن ٢٠٢٦١٢١٩٢١٠٠٠
 * و٢٠٢٦١٢١٩٢٢٠٠٠ و٢٠٢٦١٢١٩٢٣٠٠٠). الملف ده **النسخة اللي الشاشة بتقرا منها**: نفس المفاتيح
 * بالحرف، ونفس الافتراضي، عشان الشاشة تقفل زرار قبل ما يتدوس بدل ما تفتحه والسيرفر يرفض بعدين.
 *
 * تلات حالات مش حالتين:
 *  - `allowed`: الدور/المستخدم مسموح له.
 *  - `denied`: مقفول بقرار صاحب الحساب (صف في `role_permissions` أو `user_permissions`)، أو
 *    بالافتراضي (الموردين وتكلفة الشراء على المندوب).
 *  - `unknown`: الجهاز ما يعرفش الدور ولا الصلاحيات لسه. دي **مش** «مقفول» ومش «مسموح»: الشاشة
 *    تقول «لسه ما نزلتش» وزرار تحديث، مش تقول للمندوب إن صاحب الحساب قفلها وهو ما قفلش حاجة.
 *
 * والدوال هنا نقيّة: كاش داخلة، قرار خارجة — عشان تتختبر من غير شبكة ولا متصفح.
 */
import type { Role } from "./permissions";

export type PermissionKey =
  | "suppliers"
  | "purchase_cost"
  | "profits"
  | "reports"
  | "other_reps_invoices"
  | "party_balances"
  | "invoice_edit_delete"
  | "backup"
  | "users"
  | "price_lists"
  | "cheques"
  | "expenses"
  | "customers"
  | "products"
  | "stock"
  | "orders"
  | "visits"
  | "collections"
  | "settings"
  | "activations"
  | "purchase_invoices";

/**
 * نفس `permission_keys()` في القاعدة بالحرف (المفتاح والاسم والترتيب). اختبار
 * `permissions-device.test.ts` بيقرا ملف الميجريشن ويتأكد إن القايمتين متطابقتين — مفتاح جديد في
 * القاعدة من غير سطر هنا معناه صلاحية مالهاش زرار في الشاشة.
 */
export const PERMISSION_KEYS: ReadonlyArray<{ key: PermissionKey; label: string; sort: number }> = [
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
  { key: "purchase_invoices", label: "فواتير الشراء", sort: 210 },
];

const LABELS: Record<string, string> = Object.fromEntries(PERMISSION_KEYS.map((k) => [k.key, k.label]));

/** اسم الصلاحية بالعربي، أو المفتاح نفسه لو القاعدة فيها مفتاح لسه ما وصلش للشاشة. */
export function permissionLabel(key: string): string {
  return LABELS[key] ?? key;
}

export type PermissionState = "allowed" | "denied" | "unknown";

/** آخر صلاحيات نزلت من السيرفر لصاحب الجهاز. */
export interface PermissionCache {
  companyId: string;
  /** وقت النزول — للعرض وللتشخيص بس؛ الحكم مش بيتغيّر بالوقت. */
  at: number;
  /**
   * **الدور اللي الكاش اتكتب بيه** (٢٥ ديسمبر ٢٠٢٦): الكاش كان بيحكم من غير ما يعرف الدور اللي
   * اتكتب فيه — فمندوب اتقفل عليه الموردين والشراء، ولما يترقّى مدير ويفتح البرنامج من غير نت،
   * الكاش القديم يفضل يقفل عليه ٢١ صلاحية من ٢١ ويقول له **«صاحب الحساب قافل عليك»** وهي كذب.
   * والعكس أخطر: مدير اترجّع مندوب وهو في الشارع، الكاش القديم يفضل يفتح له فواتير المناديب
   * والتكلفة والموردين — **سحب صلاحية مش بيسحبها**.
   */
  role?: string | null;
  rows: Partial<Record<string, boolean>>;
}

/**
 * نفس `permission_default()` في القاعدة: المالك دايماً مسموح، والمندوب مقفول عليه الموردين
 * وتكلفة الشراء، والباقي مفتوح. أي تغيير هنا لازم يتغيّر هناك كمان.
 */
export function permissionDefault(role: Role, key: string): boolean {
  if (role === "owner") return true;
  // المندوب: الموردين وتكلفة الشراء وفواتير الشراء مقفولين. المدير مفتوح له كل حاجة (قرار مينا
  // ٢٤ ديسمبر: ما نقفلش المدير، ممكن نكسر شغل شركة كاملة بيه).
  /**
   * **فواتير المناديب التانيين مقفولة كمان** (٢٥ ديسمبر ٢٠٢٦): قاعدة مينا «المندوب يشوف فواتيره هو
   * وتقاريره هو بس». المفتاح كان مفتوح افتراضيًا، فالسيرفر كان بيبعت للمندوب فواتير كل المناديب
   * والفلاتر على الجهاز بس هي اللي بتخفيهم. المفتاح بيفضل موجود، والمالك يفتحه لو عايز.
   */
  if (
    role === "rep" &&
    (key === "suppliers" ||
      key === "purchase_cost" ||
      key === "purchase_invoices" ||
      /**
       * **الأرباح مقفولة للمندوب افتراضيًا** (٢٥ ديسمبر ٢٠٢٦، مراجعة الصلاحيات: `profits.tsx` بتسأل
       * المفتاح، والمفتاح كان بيرجع مسموح للمندوب — ١٧ من ٢١ — حتى مع `purchase_cost` مقفول. يعني
       * المندوب يشوف الربح، ومنه التكلفة غير مباشرة. نفس قاعدة التكلفة وفواتير الشراء.
       */
      key === "profits" ||
      /**
       * **إدارة المستخدمين والإعدادات والنسخة الاحتياطية مقفولة على المندوب** (٢٥ ديسمبر ٢٠٢٦،
       * قرار المنسّق): المندوب ما يديرش مستخدمين، وما يغيّرش إعدادات الشركة، وما يعملش نسخة من شغل
       * الشركة. تعديل/حذف الفواتير: **مقفول افتراضيًا للمندوب والمشرف** — المشرف مقفول عنده
       * `invoice_edit_delete`، والتسلسل بينزّل القفل للمندوب؛ وبيتفتح للمندوب بس لما المالك يمنحه
       * بصف مكتوب، لأن القرار المكتوب بيغلب الافتراضي (٣١ ديسمبر ٢٠٢٦).
       */
      key === "users" ||
      key === "settings" ||
      key === "backup" ||
      key === "other_reps_invoices")
  )
    return false;
  /**
   * **المشرف: شغل مناديبه مفتوح، وفلوس الشركة مقفولة** (٢٥ ديسمبر ٢٠٢٦، قرار مينا بالحرف).
   */
  if (role === "supervisor") {
    return !(
      key === "suppliers" ||
      key === "purchase_cost" ||
      key === "purchase_invoices" ||
      key === "profits" ||
      key === "cheques" ||
      key === "collections" ||
      key === "invoice_edit_delete" ||
      key === "backup" ||
      key === "users" ||
      key === "settings" ||
      key === "price_lists"
    );
  }
  return true;
}

/**
 * حكم الصلاحية: صف المستخدم، وبعده افتراضي الدور، وبعده «مش معروف».
 * (صف الدور نفسه بيوصل مطبّق من السيرفر في `my_permissions()`، فما ينفعش يتقرا هنا تاني.)
 */
export function permissionState(
  cache: PermissionCache | null | undefined,
  role: Role | null | undefined,
  key: string,
): PermissionState {
  /**
   * **الكاش بيسرّع، مش بيحكم** (٢٥ ديسمبر ٢٠٢٦): لو الكاش اتكتب لدور تاني غير الدور الحالي، صفوفه
   * مش حكم على المستخدم ده — بنرجّع لافتراضي الدور الحالي لحد ما الفريق ينزل من السيرفر.
   * من غير كده: ترقية أو تنزيل دور مش بتسري على الجهاز، وسحب صلاحية ما بيسحبش.
   */
  const cacheRole = cache?.role ?? null;
  const sameRole = !cacheRole || !role || cacheRole === role;
  const stored = sameRole ? cache?.rows?.[key] : undefined;
  if (typeof stored === "boolean") return stored ? "allowed" : "denied";
  if (role) return permissionDefault(role, key) ? "allowed" : "denied";
  return "unknown";
}

/** خريطة كل المفاتيح مرة واحدة — للشاشة اللي بتعرض «صلاحياتك». */
export function permissionStates(
  cache: PermissionCache | null | undefined,
  role: Role | null | undefined,
): Array<{ key: PermissionKey; label: string; state: PermissionState }> {
  return PERMISSION_KEYS.map((k) => ({ key: k.key, label: k.label, state: permissionState(cache, role, k.key) }));
}

/** الافتراضي لكل مفتاح لدور — بيستخدمه صاحب الحساب في الشاشة عشان يعرف «الافتراضي إيه». */
export function roleDefaults(role: Role): Array<{ key: PermissionKey; label: string; allowed: boolean }> {
  return PERMISSION_KEYS.map((k) => ({ key: k.key, label: k.label, allowed: permissionDefault(role, k.key) }));
}
