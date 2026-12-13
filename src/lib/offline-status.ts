import { useEffect, useSyncExternalStore } from "react";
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

/* ---- which copies the screen in front of him is showing ---- */

const NO_KEYS: string[] = [];
let declaredKeys: string[] = NO_KEYS;
const declaredListeners = new Set<() => void>();

/**
 * The strip used to speak for the whole app: one list served from the device anywhere - a price
 * list he opened an hour ago, the home totals, a customer list - kept «الأرقام من نسخة محفوظة»
 * over the statement he was reading, with a time from before the receipt he had just saved. The
 * statement's own numbers were live. A warning that points at the wrong screen teaches him to
 * ignore the warning.
 *
 * A screen that shows money declares the lists it is actually showing, and the strip reports only
 * those. A screen that declares nothing keeps the old behaviour, so no screen loses its warning.
 */
export function useDeclareCopies(keys: readonly string[]): void {
  const joined = keys.join(",");
  useEffect(() => {
    const next = joined ? joined.split(",") : NO_KEYS;
    const same = next.length === declaredKeys.length && next.every((k, i) => k === declaredKeys[i]);
    if (!same) {
      declaredKeys = next.length ? next : NO_KEYS;
      for (const listener of declaredListeners) listener();
    }
    return () => {
      if (declaredKeys === NO_KEYS) return;
      declaredKeys = NO_KEYS;
      for (const listener of declaredListeners) listener();
    };
  }, [joined]);
}

export function declaredCopiesSnapshot(): string[] {
  return declaredKeys;
}

export function subscribeDeclaredCopies(listener: () => void): () => void {
  declaredListeners.add(listener);
  return () => declaredListeners.delete(listener);
}

/** The copies the strip may speak about: only the ones the screen in front of him is showing. */
export function copiesOnScreen<T extends { key: string }>(copies: T[], declared: readonly string[]): T[] {
  if (declared.length === 0) return copies;
  return copies.filter((c) => declared.includes(c.key));
}
