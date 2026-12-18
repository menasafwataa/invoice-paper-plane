/** Asks the app layout to lock the screen right away (used by the "lock now" button). */
export const LOCK_EVENT = "app-lock-now";
export function lockNow() {
  window.dispatchEvent(new Event(LOCK_EVENT));
}

/** Whether the app should lock after being away/idle for `elapsedMs`. */
export function shouldAutoLock(timeoutMinutes: number, elapsedMs: number): boolean {
  if (timeoutMinutes < 0) return false;
  return elapsedMs >= timeoutMinutes * 60_000;
}
