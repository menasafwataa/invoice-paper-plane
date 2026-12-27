import { useSyncExternalStore } from "react";
import { isLocalOnly } from "./local-only";
import {
  isNotLoaded,
  lastLiveAtSnapshot,
  notLoadedVersionSnapshot,
  servedCopiesSnapshot,
  subscribeLastLive,
  subscribeNotLoaded,
  subscribeServedCopies,
  type ServedCopy,
} from "./offline-cache";

/**
 * The little a screen needs to know about the device copy: whether a list it is showing was
 * never downloaded (so its empty state must say that instead of "none"), and when the server
 * last answered here.
 */
export function useNotLoaded(key: string): boolean {
  // **#418**: القيمة كانت بتتقرا من حالة الموديول وقت الرسم، والـ`useSyncExternalStore` كان
  // بيستخدم رقم نسخة (`notLoadedVersionSnapshot`) — فالسيرفر بيرسم `false` (الموديول فاضي) والمتصفح
  // بيرسم `true` (المخزن اتقرا من الجهاز) قبل ما React يعرف إن فيه فرق ⇒ «Hydration failed» في كل
  // صفحة فيها قايمة لسه ما نزلتش. الـsnapshot بقى هو القيمة نفسها، ولسيرفر ثابت `false`.
  /**
   * **بوابات السيرفر في الوضع المحلي** (٢٧ ديسمبر ٢٠٢٦، الوالد: «كل واحدة فيهم قافلة شاشة على حاجة
   * مش هتيجي أبدًا — دي بقايا الترحيل المحلي»).
   *
   * `isNotLoaded` بتتنضّف بس من مسارات التنزيل من السيرفر (`offline-cache.ts:1282/1295/3093/3183/3224`)،
   * وفي الوضع المحلي مفيش تنزيل أصلًا: العلم يفضل مرفوع للأبد، فالشاشة تقول «غير متاح» والرقم محسوب
   * على الجهاز. في الوضع المحلي مصدر الحقيقة هو الجهاز، فمفيش «ما نزلتش».
   *
   * بره الوضع المحلي السلوك زي ما هو بالحرف.
   */
  return useSyncExternalStore(subscribeNotLoaded, () => !isLocalOnly() && isNotLoaded(key), () => false);
}

const NO_COPIES: ServedCopy[] = [];

/**
 * When the copy on screen for this list was saved, or undefined when the server answered.
 *
 * A screen that prints money asks this before it trusts a number: a saved copy can be days old,
 * and a stale price or balance looks exactly like a live one.
 */
export function useServedSavedAt(key: string): number | undefined {
  const copies = useSyncExternalStore(subscribeServedCopies, servedCopiesSnapshot, () => NO_COPIES);
  return copies.find((c) => c.key === key)?.savedAt;
}

/** When the server last answered a read on this device. 0 means never. */
export function useLastSyncedAt(): number {
  return useSyncExternalStore(subscribeLastLive, lastLiveAtSnapshot, () => 0);
}

/** Whether the phone has a connection right now, kept current as it changes. */
export function useOnlineNow(): boolean {
  return useSyncExternalStore(
    (listener) => {
      window.addEventListener("online", listener);
      window.addEventListener("offline", listener);
      return () => {
        window.removeEventListener("online", listener);
        window.removeEventListener("offline", listener);
      };
    },
    () => (typeof navigator === "undefined" ? true : navigator.onLine),
    () => true,
  );
}
