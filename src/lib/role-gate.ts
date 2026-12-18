/**
 * بوابة الدور في الواجهة: الزرار اللي مش مسموح للدور ده **يتقفل قبل ما يتدوس**، مش يتفتح ويتترفض.
 *
 * القاعدة اللي مينا قالها (18 ديسمبر 2026): «أي زرار بيعمل حاجة مش مسموحة لدور المستخدم — يتقفل في
 * الشاشة، مش يتفتح ويترفض بعدين». و`settings.tsx` كان بيعمل العكس: `!me` كانت بتفتح الحقل لأي حد.
 *
 * **الدور مش معروف = مقفول** (مش مفتوح): جهاز لسه ما نزّلش نسخة الفريق ما يعرفش إن المستخدم مندوب،
 * وفتح الزرار له معناه إنه يعدّل وبعدين يترفض من السيرفر — «مش متاح دلوقتي» أصدق.
 */
import { roleOnDevice } from "./rep-scope";

export type Role = "owner" | "manager" | "rep";

/** الدور المعروف على الجهاز، أو null لما لسه ما اتعرفش. */
export function knownRole(userId: string | null): Role | null {
  const raw = roleOnDevice(userId);
  return raw === "owner" || raw === "manager" || raw === "rep" ? raw : null;
}

/**
 * هل الدور ده يقدر يعمل العملية دي؟ `allowed` هي الأدوار المسموح لها.
 * دور مش معروف = **مش مسموح**.
 */
export function roleAllows(userId: string | null, allowed: readonly Role[]): boolean {
  const role = knownRole(userId);
  if (!role) return false;
  return allowed.includes(role);
}

/** المالك والمدير: النسخة الاحتياطية · الاستيراد · العهدة · الشيكات · إعدادات الشركة. */
export const MANAGERS_ONLY: readonly Role[] = ["owner", "manager"];
