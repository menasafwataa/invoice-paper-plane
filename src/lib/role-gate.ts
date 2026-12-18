/**
 * بوابة الدور في الواجهة: الزرار اللي مش مسموح للدور ده **يتقفل قبل ما يتدوس**، مش يتفتح ويتترفض.
 *
 * **مصدر واحد للحقيقة**: `capabilities()` في `permissions.ts` هو اللي بيقول الدور ده يعمل إيه. الملف
 * ده ما بيضيفش جدول صلاحيات تاني — بيسأل نفس الدالة، بس بالدور اللي على الجهاز لما السيرفر ما ردّش
 * (أوفلاين، أو أول فتحة). عشان كده `P68` (مصدرين للدور) ما يتكررش هنا.
 *
 * القاعدة اللي مينا قالها (18 ديسمبر 2026): «أي زرار بيعمل حاجة مش مسموحة لدور المستخدم — يتقفل في
 * الشاشة، مش يتفتح ويترفض بعدين».
 *
 * **الدور مش معروف = مقفول** (مش مفتوح): جهاز لسه ما نزّلش نسخة الفريق ما يعرفش إن المستخدم مندوب،
 * وفتح الزرار له معناه يعدّل وبعدين يترفض من السيرفر.
 */
import { capabilities, roleOf, type Capabilities } from "./permissions";
import { roleOnDevice } from "./rep-scope";

/** الدور المعروف على الجهاز، أو null لما لسه ما اتعرفش. */
export function knownRole(userId: string | null): string | null {
  return roleOnDevice(userId);
}

/**
 * هل الدور ده عنده القدرة دي؟ بيسأل `capabilities()` — نفس الحكم اللي الشاشات التانية بتستخدمه.
 * دور مش معروف = **مش مسموح**.
 */
export function deviceAllows(userId: string | null, capability: keyof Capabilities): boolean {
  const role = knownRole(userId);
  if (!role) return false;
  return capabilities(roleOf(role))[capability] === true;
}

/** القدرة المطلوبة للنسخة الاحتياطية والاستيراد: إدارة الشركة (مالك أو مدير). */
export const COMPANY_ADMIN: keyof Capabilities = "manageCompany";
