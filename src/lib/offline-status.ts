import { useSyncExternalStore } from "react";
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
  useSyncExternalStore(subscribeNotLoaded, notLoadedVersionSnapshot, () => 0);
  return isNotLoaded(key);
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

/**
 * النسخة اللي على الشاشة لهذا المفتاح: وقتها وهل هي ناقصة. `undefined` يعني السيرفر جاوب.
 *
 * الشاشة اللي بتطبع فلوس بتحتاج الاتنين: «قديمة» حاجة و«ناقصة» حاجة تانية — رقم الفترة سنة
 * من نسخة بتغطي ٩٠ يوم مش رقم قديم، ده رقم أصغر من الحقيقة (عيب ٤٩).
 */
export function useServedCopy(key: string): ServedCopy | undefined {
  const copies = useSyncExternalStore(subscribeServedCopies, servedCopiesSnapshot, () => NO_COPIES);
  return copies.find((c) => c.key === key);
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
