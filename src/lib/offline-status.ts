import { useSyncExternalStore } from "react";
import {
  isNotLoaded,
  lastLiveAtSnapshot,
  notLoadedVersionSnapshot,
  subscribeLastLive,
  subscribeNotLoaded,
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
