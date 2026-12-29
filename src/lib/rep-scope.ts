/**
 * فلتر المندوب على نسخة الجهاز.
 *
 * السيرفر بيقفل على المندوب أصلاً: سياسات `invoices` و`invoice_items` و`payments` و`expenses` و
 * `quotations` و`rep_advances` كلها `is_company_admin OR created_by = auth.uid()` (أو `member_id`)،
 * فالكود ده مش بديل عن سياسة ولا بيغيّرها. اللي بيخصه هو **نسخة الجهاز**: جهاز اتنزّل عليه شغل
 * الشركة كله وقت ما الحساب كان مالك أو مدير، وبعدين بقى مندوب — الكاش بيفضل فيه شغل غيره ويظهرله
 * أوفلاين، والسيرفر مش موجود عشان يمنعه.
 *
 * قاعدة مينا (١٨ ديسمبر ٢٠٢٦) — **اتعدّلت**: الصف اللي مالوش مالك (اتعمل قبل ما العمود يتنزّل) بقى
 * **بيتخفي** كمان، لأن مندوب ياخد صفوف مش بتاعته أسوأ من نقص في نسخته. اللي بيتشال بيتقال بالرقم في
 * نسخته الاحتياطية (`_meta.omitted_no_owner`) — أمان وشفافية، مش اختفاء في صمت.
 * (كان مكتوب هنا العكس، والكود بيعمل الصح — التعليق الغلط ده اتصلح.)
 *
 * والدور بيتقرا من الجهاز من غير أي انتظار شبكة: أي انتظار هنا معناه قايمة واقفة على السبينر.
 */
import { storedUserId } from "./auth-session";
import { isLocalOnly } from "./local-only";

const ROLE_KEY = (userId: string) => `role-v1:${userId}`;

let memo: { uid: string | null; role: string | null } | null = null;

/** الدور آخر مرة السيرفر قاله. بيتنادى من `teamQuery` بس، والجهاز بيفتكره للفتحة الجاية. */
export function saveRoleOnDevice(userId: string | null, role: string | null): void {
  if (!userId) return;
  /**
   * **الدور المعروف ما يتمسحش بدور فاضي** (٢٨ ديسمبر ٢٠٢٦). النداء اللي في `data.ts:5724` بيسلّم
   * `me?.role ?? null` بعد قراءة `company_members`: لو القراءة رجعت بلا صفّه (أو بلا عمود الدور)،
   * كانت بتكتب `""` — أي «مفيش دور» — والجهاز يفقد دوره بنفسه، والفلتر يفك، والشاشات تقول «الفرع
   * مش معروف». الفاضي معناه «السيرفر ما قالش»، مش «الدور اتشال». الشيل الحقيقي بيحصل من
   * `forgetRoleOnDevice(userId)` اللي بيمسح المفتاح بالسكوت ده مش دوره.
   */
  if (!role) {
    const known = readStoredRole(userId);
    if (known) return;
  }
  memo = { uid: userId, role };
  try {
    localStorage.setItem(ROLE_KEY(userId), role ?? "");
  } catch {
    // مفيش مكان نحفظ فيه: الفلتر بيقف، والسيرفر لسه بيمنع القراءة.
  }
}

/** الدور المكتوب على الجهاز، من غير ما يلمس الذاكرة المؤقتة. */
function readStoredRole(userId: string): string | null {
  try {
    const raw = localStorage.getItem(ROLE_KEY(userId));
    return raw ? raw : null;
  } catch {
    return null;
  }
}

/** بينسى الذاكرة المؤقتة (خروج من الحساب): الحساب اللي بعده ما يورثش دور اللي قبله. */
export function forgetRoleOnDevice(userId?: string | null): void {
  memo = null;
  // بالمعرّف: المفتاح بيتشال (الحساب المقفول مالهوش بيانات على الجهاز)، والنداء من غير معرّف
  // بيمسح الذاكرة بس زي الأول.
  if (!userId) return;
  try {
    localStorage.removeItem(ROLE_KEY(userId));
  } catch {
    // مفيش تخزين: مفيش حاجة تتشال.
  }
}

/** الدور المحفوظ على الجهاز، أو null لما ما اتعرفش لسه (أول فتحة، أو جهاز عمره ما فتح الفريق). */
export function roleOnDevice(userId: string | null): string | null {
  if (!userId) return null;
  if (memo && memo.uid === userId) return memo.role;
  try {
    const raw = localStorage.getItem(ROLE_KEY(userId));
    if (raw === null) return null;
    const role = raw === "" ? null : raw;
    memo = { uid: userId, role };
    return role;
  } catch {
    return null;
  }
}

export interface RepScope {
  /** true لما الشاشة تتقفل على مستندات المندوب نفسه. */
  filtering: boolean;
  userId: string | null;
}

/**
 * نطاق الشاشة. الدور مش معروف = مفيش فلتر (السيرفر هو اللي بيقفل)، ومفيش تخمين.
 */
export function computeRepScope(role: string | null, userId: string | null): RepScope {
  // مفيش مستخدم معروف = مفيش مقارنة تتقارن. (الجلسة موجودة دايمًا على الشاشات دي.)
  if (!userId) return { filtering: false, userId };
  // **منع افتراضي**: النطاق بيبدأ بمستندات المستخدم نفسه، والدور المعروف (مالك/مدير) هو اللي
  // بيوسّعه. الدور المش معروف ما بيفتحش كل حاجة — لأن الاعتماد على «الدور هيتحفظ بعد شوية» بيخلي
  // الأمان متوقف على ترتيب فتح الشاشات، وأول شاشة على جهاز نضيف أوفلاين كانت بتسرّب شغل مندوب
  // تاني (قاسه التشغيل، P76).
  if (role === "owner" || role === "manager") return { filtering: false, userId };
  return { filtering: true, userId };
}

/**
 * **الشركة ذات المستخدم الواحد: مفيش نطاق مندوب أصلًا** (٢٩ ديسمبر ٢٠٢٦، مينا: «ناقص» على كل الأرصدة).
 *
 * `computeRepScope` بيمنع افتراضيًا لما الدور مش معروف، وده صح لما فيه مندوبين. لكن في الوضع المحلي
 * الشركة كلها **مستخدم واحد** — مفيش «شغل حد تاني» يتخبى. والنتيجة اللي شفناها: ٩ سندات قبض
 * (٥٨٬٤٢٠٫١٥) على الجهاز ومش داخلة في أي رصيد، وكل صف بلا `created_by` (المستورد والقديم) مختفي
 * من الأرصدة والقوايم. الفلتر مش بيحمي حد هنا، هو بس بيمسح مستندات المستخدم نفسه.
 *
 * في وضع السيرفر (أكتر من عضو) كل حاجة زي ما هي: المنع الافتراضي بيفضل.
 */
export function currentRepScope(): RepScope {
  const userId = storedUserId();
  if (isLocalOnly()) return { filtering: false, userId };
  return computeRepScope(roleOnDevice(userId), userId);
}

/**
 * مفتاح النطاق اللي بيدخل جوّه `queryKey` (P76).
 *
 * الفلتر بيتحسب جوّه `queryFn`، فلو المفتاح ما اتغيّرش مع الدور، القايمة اللي اتقرت والمستخدم مندوب
 * (أو والدور لسه ما اتعرفش) بتفضل في الكاش بعد ما يبقى مالك/مدير. النتيجة: أرقام ناقصة على الشاشة
 * لحد ما الكاش يزهّق لوحده.
 *
 * القراءة من الجهاز بس (localStorage)، زي `roleOnDevice`: مفيش انتظار شبكة، والمفتاح بيتغيّر في
 * نفس اللحظة اللي الدور بيتغيّر فيها.
 */
export function scopeKey(): string {
  const userId = storedUserId();
  if (!userId) return "none";
  const role = roleOnDevice(userId);
  if (role === "owner" || role === "manager") return role;
  return "self";
}

/**
 * الصف ظاهر للمندوب؟
 * - مفيش مالك مسجّل (اتعمل على الجهاز ولسه ما اترفعش، أو محفوظ قبل العمود): ظاهر.
 * - المالك هو نفسه: ظاهر.
 * - المالك حد تاني: مخفي.
 */
export function rowVisibleToRep(
  row: { created_by?: string | null; member_id?: string | null },
  scope: RepScope,
  field: "created_by" | "member_id" = "created_by",
): boolean {
  if (!scope.filtering) return true;
  const owner = row[field];
  // صف بلا مالك (المستورد والقديم) مش مندوبي: المندوب ما يشوفش مبيعات مش بتاعته (مينا، 18 ديسمبر
  // 2026). قبل كده كان بيظهر للكل. المالك والمدير مش داخلين الفلتر أصلاً (`filtering` = false عندهم).
  if (!owner) return false;
  return owner === scope.userId;
}

/**
 * الفلتر نفسه. `field` بيتغيّر للعهد: عهدة المندوب بيكتبها المدير، فاللي بيملكها هو `member_id`
 * مش اللي كتبها — الفلتر بـ`created_by` كان هيخفي للمندوب عهدته هو.
 */
export function filterRowsForRep<T extends { created_by?: string | null; member_id?: string | null }>(
  rows: T[],
  scope: RepScope,
  field: "created_by" | "member_id" = "created_by",
): T[] {
  if (!scope.filtering) return rows;
  return rows.filter((r) => rowVisibleToRep(r, scope, field));
}
