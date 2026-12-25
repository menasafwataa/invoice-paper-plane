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
import { cairoDay } from "./cairo-time";
import { readQueue, removeQueued } from "./offline-queue";
import { dropWrite, readWrites } from "./write-queue";
import { forgetPermissionCache } from "./permissions-api";

export interface RoleStamp {
  role: Role;
  companyId: string;
  at: number;
  /** الدور اتغيّر والنسخة مستنية المسح: الطابور كان فيه شغل لسه ما اتبعتش. */
  blockedSince?: number;
}

/** سطر ما اتبعتش بقاله قد إيه، وبعد كده بنسأل المستخدم قبل ما يتشال. */
const STUCK_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

export interface UnsentItem {
  id: string;
  kind: "invoice" | "write";
  /** اللي بيتعرض للمستخدم: الفاتورة ورقمها وتاريخها. */
  label: string;
  at: number;
}

function hasUnsent(userId: string): boolean {
  return readQueue(userId).length > 0 || readWrites(userId).length > 0;
}

/** السطور اللي عدّت ٧ أيام في الطابور — اللي هتتشال لو المستخدم وافق. */
export function unsentOlderThanDeadline(userId: string, now = Date.now()): UnsentItem[] {
  const out: UnsentItem[] = [];
  const day = (t: number) => cairoDay(new Date(t).toISOString());
  for (const q of readQueue(userId)) {
    const at = Number(q.createdAt) || 0;
    if (now - at < STUCK_LIMIT_MS) continue;
    const what = q.number ? `فاتورة رقم ${q.number}` : q.kind === "update" ? "تعديل فاتورة" : "فاتورة لسه ما اتبعتتش";
    out.push({ id: q.localId, kind: "invoice", label: `${what} — ${day(at)}`, at });
  }
  for (const w of readWrites(userId)) {
    const at = Number((w as { createdAt?: number }).createdAt) || 0;
    if (now - at < STUCK_LIMIT_MS) continue;
    out.push({ id: w.qid, kind: "write", label: `حركة (${w.op}) — ${day(at)}`, at });
  }
  return out;
}

/** النسخة مستنية مسح: الطابور كان فيه شغل وقت تغيير الدور. */
export function scopeWipePending(userId: string): boolean {
  return readRoleStamp(userId)?.blockedSince !== undefined;
}

const KEY = (userId: string) => `role-scope-v1:${userId}`;

export function readRoleStamp(userId: string | null | undefined): RoleStamp | null {
  if (!userId || typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY(userId));
    if (!raw) return null;
    const v = JSON.parse(raw) as RoleStamp;
    if (!v || typeof v.role !== "string") return null;
    // **`blockedSince` ما تتشالش** (٢٢ ديسمبر ٢٠٢٦): كانت بتترمي هنا، فـ`scopeWipePending()` ترجّع
    // `false` دايمًا وكود مسح نسخة الشركة القديمة ما بيشتغلش أبدًا.
    return {
      role: roleOf(v.role),
      companyId: String(v.companyId ?? ""),
      at: Number(v.at) || 0,
      ...(Number(v.blockedSince) ? { blockedSince: Number(v.blockedSince) } : {}),
    };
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

export type ScopeOutcome = "first" | "kept" | "cleared" | "blocked";

/**
 * يطبّق صلاحية الدور على نسخة الجهاز. بيرجّع اللي حصل، والشاشة بتقول للمندوب إن النسخة القديمة
 * اتشالت لو ده اللي حصل.
 */
export function enforceRoleScope(input: {
  userId: string;
  role: string | null | undefined;
  companyId: string | null | undefined;
  /** المستخدم شاف اللي هيتشال من الطابور وأكد: السطور اللي عدّت ٧ أيام تتشال. */
  discardUnsent?: boolean;
}): ScopeOutcome {
  const role = roleOf(input.role);
  const companyId = String(input.companyId ?? "");
  const previous = readRoleStamp(input.userId);
  // مصدر واحد للدور: نفس المفتاح اللي الفلترة بتقرا منه.
  saveRoleOnDevice(input.userId, role);
  /**
   * **تغيير الدور بيمسح كاش الصلاحيات** (٢٥ ديسمبر ٢٠٢٦): الكاش كان بيفضل حكم من الدور القديم —
   * فمندوب اترقّى مدير بيفتح من غير نت يلاقي «مش مسموح» في كل شاشة ورسالة «صاحب الحساب قافل عليك»
   * وهي كذب، ومدير اترجّع مندوب بيفضل شايف فواتير المناديب والتكلفة. الكاش بيتشال لحظة ما الدور
   * يتغيّر، والافتراضي بيتحسب من الدور الجديد لحد ما الفريق ينزل.
   */
  if (!previous || previous.role !== role) forgetPermissionCache(input.userId);
  if (!previous) {
    writeRoleStamp(input.userId, { role, companyId, at: Date.now() });
    return "first";
  }
  const downgraded = previous.role !== "rep" && role === "rep";
  const companyMoved = !!previous.companyId && !!companyId && previous.companyId !== companyId;
  if (!downgraded && !companyMoved) {
    writeRoleStamp(input.userId, { role, companyId: companyId || previous.companyId, at: Date.now() });
    return "kept";
  }
  // **شغل مينا ما يتمسحش في السكوت أبدًا** (قرار المنسّق، ٢٠ ديسمبر ٢٠٢٦): لو الطابور فيه أي سطر
  // لسه ما اتبعتش، الدور بيتغيّر (والفلترة بتحمي من أول لحظة) والنسخة بتفضل، والختم القديم بيفضل
  // مكانه عشان الفحص يرجع يمسح أول ما الطابور يفضى.
  const keepOldStamp = () =>
    writeRoleStamp(input.userId, {
      role: previous.role,
      companyId: previous.companyId,
      at: previous.at,
      blockedSince: previous.blockedSince ?? Date.now(),
    });
  if (hasUnsent(input.userId)) {
    // بعد ٧ أيام السطر العالق بيقفل المسح للأبد، فبنسمح بشيله **بس** بعد ما المستخدم يشوف إيه
    // اللي هيتشال بالظبط ويأكد (`discardUnsent`). مفيش شيل في السكوت، ومفيش قفل للأبد.
    if (!input.discardUnsent) {
      keepOldStamp();
      return "blocked";
    }
    for (const item of unsentOlderThanDeadline(input.userId)) {
      if (item.kind === "invoice") removeQueued(input.userId, item.id);
      else dropWrite(input.userId, item.id);
    }
    if (hasUnsent(input.userId)) {
      keepOldStamp();
      return "blocked";
    }
  }
  writeRoleStamp(input.userId, { role, companyId: companyId || previous.companyId, at: Date.now() });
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
