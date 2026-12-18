/**
 * دور الجهاز: بيتحفظ على الجهاز عشان القوايم تتفلتر بيه أوفلاين، ولما ينزل لمندوب بتتمسح نسخة
 * الشركة اللي كانت عليه.
 *
 * السيناريو اللي ده بيحمي منه: صاحب حساب (أو مدير) بيفتح البرنامج على موبايل، فالكاش بيتعمّر
 * بفواتير وسندات ومصاريف الشركة كلها. بعدين الدور بيتغيّر لمندوب — أو الموبايل بيتسلّم لمندوب
 * تاني على نفس الحساب. من غير الكلام ده، المندوب بيفتح البرنامج في الشارع (مفيش سيرفر يسأله)
 * ويلاقي شغل الشركة كله على الشاشة: مش من حقه، ومينا مش عايز كده.
 *
 * اللي بيحصل:
 *  - أول مرة: بنكتب الدور والشركة، ومفيش مسح.
 *  - نفس الدور ونفس الشركة: مفيش حاجة.
 *  - الدور بقى مندوب (كان مدير/مالك) أو الشركة اتغيّرت: نسخة الجهاز بتتمسح (وكل القوايم تتنزّل
 *    تاني باللي من حقه)، والعلامة «مكتمل» بتتشال معاها عشان ما تقولش «النسخة كاملة» وهي مش كده.
 *
 * العلاقة بـ`rep-scope.ts`: الفلترة صف-بصف على القوايم هناك، والملف ده طبقة فوقها بتشيل النسخة
 * القديمة كلها مرة واحدة لما الدور ينزل. الاتنين مش بديلين لبعض: الفلترة بتمنع صف يظهر، والمسح
 * بيمنع نسخة قديمة تفضل على الجهاز أصلًا (وتشتغل حتى لو الفلترة اتخطّت في شاشة نسيت تفلتر).
 *
 * ومصدر الدور واحد: `rep-scope.ts` هو اللي بيكتب الدور اللي القوايم بتتفلتر بيه، والملف ده بيكتب
 * فيه كمان عند الفحص عشان القيمتين ما يختلفوش أبداً. العلامة هنا مش نسخة تانية من الدور: هي
 * **آخر دور اتفرض على الجهاز + الشركة**، ودي اللي بتخلّي «الدور نزل» تتعرف. لو قرينا الدور من
 * `rep-scope` بعد ما الفريق اتقرا، القيمة الجديدة تكون كتبت خلاص والنزول ما يتعرفش.
 *  - الدور اتغيّر في اتجاه أعلى (مندوب بقى مدير): مفيش مسح؛ السيرفر هيرجّع صفوف أكتر في أول قراءة.
 */

import { clearOfflineMirror } from "./offline-cache";
import { clearCompleteMark } from "./list-completeness";
import { roleOf, type Role } from "./permissions";
import { saveRoleOnDevice } from "./rep-scope";

export interface RoleStamp {
  role: Role;
  companyId: string;
  at: number;
}

const KEY = (userId: string) => `role-scope-v1:${userId}`;

export function readRoleStamp(userId: string | null | undefined): RoleStamp | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) return null;
    const v = JSON.parse(raw) as RoleStamp;
    if (!v || typeof v.role !== "string") return null;
    return { role: roleOf(v.role), companyId: String(v.companyId ?? ""), at: Number(v.at) || 0 };
  } catch {
    return null;
  }
}

export function writeRoleStamp(userId: string, stamp: RoleStamp): void {
  try {
    localStorage.setItem(KEY(userId), JSON.stringify(stamp));
  } catch {
    // مساحة مش متاحة: التفلتر بيشتغل من غير العلامة، والمسح بيتأجل للفتحة الجاية.
  }
}

export type ScopeOutcome = "first" | "kept" | "cleared";

/**
 * يطبّق صلاحية الدور على نسخة الجهاز. بيرجّع اللي حصل، والشاشة بتقول للمندوب إن النسخة القديمة
 * اتشالت لو ده اللي حصل.
 */
export function enforceRoleScope(input: { userId: string; role: string | null | undefined; companyId: string | null | undefined }): ScopeOutcome {
  const role = roleOf(input.role);
  const companyId = String(input.companyId ?? "");
  const previous = readRoleStamp(input.userId);
  // مصدر واحد للدور: نفس المفتاح اللي الفلترة بتقرا منه.
  saveRoleOnDevice(input.userId, role);
  if (!previous) {
    writeRoleStamp(input.userId, { role, companyId, at: Date.now() });
    return "first";
  }
  const downgraded = previous.role !== "rep" && role === "rep";
  const companyMoved = !!previous.companyId && !!companyId && previous.companyId !== companyId;
  writeRoleStamp(input.userId, { role, companyId: companyId || previous.companyId, at: Date.now() });
  if (!downgraded && !companyMoved) return "kept";
  // نسخة الجهاز فيها بيانات مش من حق الدور الجديد: بتتمسح، والقوايم تتنزّل تاني.
  clearOfflineMirror(input.userId);
  clearCompleteMark(input.userId, "invoices");
  clearCompleteMark(input.userId, "payments");
  return "cleared";
}

/** للاختبارات: نسيان علامة الدور. */
export function forgetRoleStamp(userId: string): void {
  try {
    localStorage.removeItem(KEY(userId));
  } catch {
    // مفيش حاجة متخزنة.
  }
}
