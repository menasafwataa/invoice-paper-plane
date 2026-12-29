/**
 * **«اطلب الرقم السري قبل حذف فاتورة أو سند»** (٣٠ ديسمبر ٢٠٢٦).
 *
 * عيبان اتحادوا في نفس الوقت: الإعداد ما كانش بيعيش بعد الريلود (الذاكرة اللي القفل بيتقرا منها
 * كانت بتتكتب في مسارات القراءة بس)، والحذف ما كانش بيسأل أصلًا — فالحقل يقرا `false` والحذف يعدّي
 * بضغطة واحدة.
 *
 * القاعدتين هنا في مكان واحد، متستّتين، عشان أي مسار جديد (حذف فاتورة، حذف سند، حذف بيانات) يقرا
 * منهم بدل ما يكتب الشرط بنفسه.
 */
import type { LockMemory } from "./settings-fallback";

export interface DeletePinSettings {
  pin_for_delete?: boolean | null;
  app_pin_hash?: string | null;
}

/** الحذف لازم يسأل عن رقم سري؟ (الإعداد متسجل **و** فيه رقم سري محفوظ فعلًا) */
export function deletePinNeeded(settings: DeletePinSettings | null | undefined, destructive: boolean): boolean {
  if (!destructive) return false;
  if (!settings) return false;
  return settings.pin_for_delete === true && !!settings.app_pin_hash;
}

/**
 * **القراءة بعد الريلود**: الإعدادات اللي على الجهاز بتتطبّق فوق الافتراضي، وذاكرة القفل بتتقدّم
 * عليها — وهي اللي كانت بتفضل `false` بعد أي إعادة فتح. الترتيب ده هو اللي بيثبت إن الحفظ بيعيش:
 * `pin_for_delete` = اللي في ذاكرة القفل، وإلا اللي في الإعدادات، وإلا `false`.
 */
export function settingsWithLock(
  patch: Partial<DeletePinSettings> | null | undefined,
  lock: LockMemory | null | undefined,
): { pin_for_delete: boolean; app_pin_hash: string | null; lock_timeout_minutes: number | null } {
  return {
    pin_for_delete: lock?.pinForDelete ?? patch?.pin_for_delete ?? false,
    app_pin_hash: lock?.hash ?? patch?.app_pin_hash ?? null,
    lock_timeout_minutes: lock?.timeout ?? null,
  };
}
